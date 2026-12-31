"use server";

import { revalidatePath } from "next/cache";
import { and, eq, like, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { branches, campaigns, coupons, memberships, pointsLedger, rewards } from "@/db/schema";
import { requirePermission, type CurrentUser } from "@/lib/session";
import { logAudit } from "@/lib/audit";
import { bangkokToday, canReverseRedemption, redeemBlocker } from "@/lib/membership";
import { couponBlocker } from "@/lib/campaigns";
import { LEGACY_YEAR_END_CAMPAIGN, YEAR_END_CAMPAIGN, exactMoneySatang, redeemYearEndCouponForBill } from "@/lib/year-end-coupon";
import { formatBaht } from "@/lib/format";
import { ensureLaunchPointsReset } from "@/lib/points-reset";

export type RedeemState = { error?: string; ok?: string } | null;

const redeemSchema = z.object({
  customerId: z.coerce.number().int().positive(),
  rewardId: z.coerce.number().int().positive(),
  branchId: z.coerce.number().int().positive("กรุณาเลือกสาขา"),
});

/** Spend points on one poster reward. Re-checks balance inside the DB transaction so a double tap can't overspend. */
export async function redeemRewardAction(_prev: RedeemState, fd: FormData): Promise<RedeemState> {
  let user: CurrentUser;
  try {
    user = await requirePermission("points.redeem");
  } catch (e) {
    return { error: (e as Error).message };
  }
  const parsed = redeemSchema.safeParse({
    customerId: fd.get("customerId"),
    rewardId: fd.get("rewardId"),
    branchId: user.branchId ?? fd.get("branchId"), // scoped roles always redeem at their own branch
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { customerId, rewardId, branchId } = parsed.data;

  const [branch] = await db.select().from(branches).where(eq(branches.id, branchId));
  if (!branch) return { error: "ไม่พบสาขา" };
  const [reward] = await db.select().from(rewards).where(eq(rewards.id, rewardId));
  if (!reward) return { error: "ไม่พบรายการแลกแต้ม" };

  await ensureLaunchPointsReset();
  const result = await db.transaction(async (tx) => {
    // Serialize redemptions per member (row lock) before reading the balance.
    const [m] = await tx.select({ id: memberships.id }).from(memberships).where(eq(memberships.customerId, customerId)).for("update");
    if (!m) return { error: "ลูกค้ายังไม่เป็นสมาชิก" } as const;
    const [{ balance }] = await tx
      .select({ balance: sql<number>`coalesce(sum(${pointsLedger.points}), 0)` })
      .from(pointsLedger)
      .where(eq(pointsLedger.customerId, customerId));
    const bal = Number(balance);
    const blocker = redeemBlocker(reward, bal, bangkokToday());
    if (blocker) return { error: blocker } as const;
    const [row] = await tx
      .insert(pointsLedger)
      .values({
        customerId, type: "redeem", points: -reward.pointsCost,
        reason: `แลก ${reward.name} (${reward.code}) · ราคาสมาชิก ${formatBaht(reward.memberPriceSatang)}`,
        branchId, createdById: user.id,
      })
      .returning({ id: pointsLedger.id });
    return { ledgerId: row.id, balanceAfter: bal - reward.pointsCost } as const;
  });
  if ("error" in result) return { error: result.error };

  await logAudit({
    userId: user.id, action: "points.redeem", entity: "customer", entityId: customerId, branchId,
    details: { reward: reward.code, points: reward.pointsCost, ledgerId: result.ledgerId },
  });
  revalidatePath(`/customers/${customerId}`);
  revalidatePath("/redeem");
  return {
    ok: `แลก ${reward.name} แล้ว · -${reward.pointsCost} แต้ม (คงเหลือ ${result.balanceAfter}) · เก็บเงินราคาสมาชิก ${formatBaht(reward.memberPriceSatang)} ที่ POS`,
  };
}

const reverseMarker = (ledgerId: number) => `ยกเลิกการแลก #${ledgerId}`;

/** Cancel a same-day redemption (wrong item, customer changed mind). Adds a "reverse" row; the original row stays. */
export async function reverseRedemptionAction(_prev: RedeemState, fd: FormData): Promise<RedeemState> {
  let user: CurrentUser;
  try {
    user = await requirePermission("points.reverseRedeem");
  } catch (e) {
    return { error: (e as Error).message };
  }
  const ledgerId = Number(fd.get("ledgerId"));
  const reason = String(fd.get("reason") ?? "").trim();
  if (!ledgerId) return { error: "ไม่พบรายการ" };
  if (reason.length < 5) return { error: "ต้องระบุเหตุผลอย่างน้อย 5 ตัวอักษร" };

  await ensureLaunchPointsReset();
  const result = await db.transaction(async (tx) => {
    const [orig] = await tx.select().from(pointsLedger).where(eq(pointsLedger.id, ledgerId));
    if (!orig || orig.type !== "redeem") return { error: "รายการนี้ไม่ใช่การแลกแต้ม" } as const;
    if (user.branchId && orig.branchId !== user.branchId) return { error: "ยกเลิกได้เฉพาะรายการของสาขาตัวเอง" } as const;
    if (!canReverseRedemption(orig.createdAt)) return { error: "ยกเลิกได้เฉพาะรายการของวันนี้ (รายการเก่าให้ BOM ปรับแต้ม)" } as const;
    await tx.select({ id: memberships.id }).from(memberships).where(eq(memberships.customerId, orig.customerId)).for("update");
    const [done] = await tx
      .select({ id: pointsLedger.id })
      .from(pointsLedger)
      .where(and(eq(pointsLedger.customerId, orig.customerId), eq(pointsLedger.type, "reverse"), like(pointsLedger.reason, `${reverseMarker(ledgerId)} %`)));
    if (done) return { error: "รายการนี้ถูกยกเลิกไปแล้ว" } as const;
    await tx.insert(pointsLedger).values({
      customerId: orig.customerId, type: "reverse", points: -orig.points,
      reason: `${reverseMarker(ledgerId)} · ${reason}`, branchId: orig.branchId, createdById: user.id,
    });
    return { customerId: orig.customerId, points: -orig.points } as const;
  });
  if ("error" in result) return { error: result.error };

  await logAudit({
    userId: user.id, action: "points.reverseRedeem", entity: "customer", entityId: result.customerId,
    details: { ledgerId, points: result.points, reason },
  });
  revalidatePath(`/customers/${result.customerId}`);
  revalidatePath("/redeem");
  return { ok: `ยกเลิกแล้ว คืน ${result.points} แต้ม` };
}

/** Redeem a customer's campaign coupon at the counter (row-locked to block double redemption). */
export async function redeemCouponAction(_prev: RedeemState, fd: FormData): Promise<RedeemState> {
  let user: CurrentUser;
  try {
    user = await requirePermission("coupons.redeem");
  } catch (e) {
    return { error: (e as Error).message };
  }
  const couponId = Number(fd.get("couponId"));
  const branchId = user.branchId ?? Number(fd.get("branchId"));
  if (!Number.isInteger(couponId) || couponId <= 0 || !Number.isInteger(branchId) || branchId <= 0) return { error: "ข้อมูลคูปองหรือสาขาไม่ครบ" };

  let result: { error: string } | { customerId: number; code: string; campaignName: string; discountText: string };
  try {
    result = await db.transaction(async (tx) => {
      const [row] = await tx
        .select({ coupon: coupons, campaignCode: campaigns.code, campaignName: campaigns.name, discountText: campaigns.discountText })
        .from(coupons)
        .innerJoin(campaigns, eq(campaigns.id, coupons.campaignId))
        .where(eq(coupons.id, couponId))
        .for("update");
      if (!row) return { error: "ไม่พบคูปอง" };
      if (row.campaignCode === LEGACY_YEAR_END_CAMPAIGN) return { error: "แคมเปญ Garden ไม่ได้เปิดใช้งาน กรุณาติดต่อหัวหน้างาน" };
      if (row.campaignCode === YEAR_END_CAMPAIGN) {
        return redeemYearEndCouponForBill(tx, {
          couponId, branchId, userId: user.id,
          billNo: String(fd.get("couponBillNo") ?? ""),
          amountSatang: exactMoneySatang(fd.get("couponAmount")),
          noOtherPromo: fd.get("couponConfirmed") === "on", now: new Date(),
        });
      }
      const blocker = couponBlocker(row.coupon, bangkokToday());
      if (blocker) return { error: blocker };
      await tx.update(coupons).set({
        status: "used", usedAt: new Date(), usedBranchId: branchId, usedById: user.id,
      }).where(eq(coupons.id, couponId));
      return { customerId: row.coupon.customerId, code: row.coupon.code, campaignName: row.campaignName, discountText: row.discountText };
    });
  } catch (e) {
    const err = e as { code?: string; cause?: { code?: string } };
    if (err.code === "23505" || err.cause?.code === "23505") return { error: "บิล POS นี้ใช้คูปองไปแล้ว ห้ามใช้ซ้ำ" };
    throw e;
  }
  if ("error" in result) return { error: result.error };
  await logAudit({
    userId: user.id, action: "coupon.redeem", entity: "customer", entityId: result.customerId,
    branchId, details: { couponId, code: result.code, campaignName: result.campaignName,
      billNo: fd.get("couponBillNo"), amount: fd.get("couponAmount") },
  });
  revalidatePath("/redeem");
  revalidatePath("/campaigns");
  revalidatePath("/member/privileges");
  return { ok: `ใช้คูปอง ${result.code} (${result.discountText}) เรียบร้อยแล้ว · กรุณาบันทึกส่วนลดใน POS` };
}
