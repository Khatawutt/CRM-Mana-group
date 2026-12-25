"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { membershipTiers, rewards } from "@/db/schema";
import { requirePermission } from "@/lib/session";
import { logAudit } from "@/lib/audit";
import { toSatang } from "@/lib/format";
import { executePointsReset } from "@/lib/points-reset";

const tierSchema = z.object({
  id: z.coerce.number().int().positive(),
  minSpendBaht: z.coerce.number().min(0).max(100_000_000),
  bahtPerPoint: z.coerce.number().min(0).max(10_000),
  benefits: z.string().max(500),
});

export async function updateTierAction(_prev: string | null, fd: FormData): Promise<string | null> {
  let user;
  try {
    user = await requirePermission("settings.manage");
  } catch (e) {
    return (e as Error).message;
  }
  const p = tierSchema.safeParse({
    id: fd.get("id"),
    minSpendBaht: fd.get("minSpendBaht"),
    bahtPerPoint: fd.get("bahtPerPoint"),
    benefits: fd.get("benefits") ?? "",
  });
  if (!p.success) return "ข้อมูลไม่ถูกต้อง: " + p.error.issues[0].message;

  const [before] = await db.select().from(membershipTiers).where(eq(membershipTiers.id, p.data.id));
  if (!before) return "ไม่พบระดับสมาชิก";
  const after = {
    minSpendSatang: Math.round(p.data.minSpendBaht * 100),
    satangPerPoint: Math.round(p.data.bahtPerPoint * 100),
    benefits: p.data.benefits.trim() || null,
    approved: false, // any change needs fresh owner approval
    updatedAt: new Date(),
  };
  await db.update(membershipTiers).set(after).where(eq(membershipTiers.id, p.data.id));
  await logAudit({
    userId: user.id, action: "settings.tier.update", entity: "membership_tier", entityId: before.code,
    details: {
      before: { minSpendSatang: before.minSpendSatang, satangPerPoint: before.satangPerPoint, benefits: before.benefits },
      after: { minSpendSatang: after.minSpendSatang, satangPerPoint: after.satangPerPoint, benefits: after.benefits },
    },
  });
  revalidatePath("/membership");
  return "✓ บันทึกแล้ว";
}

const rewardBaseSchema = z.object({
  name: z.string().trim().min(1, "กรุณากรอกชื่อเมนู").max(120),
  pointsCost: z.coerce.number().int().min(1, "แต้มต้องมากกว่า 0").max(1_000_000),
  memberPriceBaht: z.coerce.number().min(0, "ราคาต้องไม่ติดลบ").max(100_000),
  normalPriceBaht: z.preprocess(
    (v) => (v === "" || v === null || v === undefined ? null : Number(v)),
    z.number().min(0).max(100_000).nullable(),
  ),
  rank: z.coerce.number().int().min(0).max(999),
  validUntil: z.preprocess(
    (v) => (typeof v === "string" && v.trim() !== "" ? v.trim() : null),
    z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "รูปแบบวันที่ไม่ถูกต้อง").nullable(),
  ),
  active: z.boolean(),
});

const createRewardSchema = rewardBaseSchema.extend({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{2,20}$/, "รหัสต้องเป็น A-Z, 0-9 ความยาว 2-20 ตัว"),
});

export async function createRewardAction(_prev: string | null, fd: FormData): Promise<string | null> {
  let user;
  try {
    user = await requirePermission("settings.manage");
  } catch (e) {
    return (e as Error).message;
  }
  const p = createRewardSchema.safeParse({
    code: fd.get("code"),
    name: fd.get("name"),
    pointsCost: fd.get("pointsCost"),
    memberPriceBaht: fd.get("memberPriceBaht"),
    normalPriceBaht: fd.get("normalPriceBaht"),
    rank: fd.get("rank") || 10,
    validUntil: fd.get("validUntil"),
    active: fd.get("active") !== "false",
  });
  if (!p.success) return "ข้อมูลไม่ถูกต้อง: " + p.error.issues[0].message;

  try {
    const [created] = await db
      .insert(rewards)
      .values({
        code: p.data.code,
        name: p.data.name,
        pointsCost: p.data.pointsCost,
        memberPriceSatang: toSatang(p.data.memberPriceBaht),
        normalPriceSatang: p.data.normalPriceBaht === null ? null : toSatang(p.data.normalPriceBaht),
        rank: p.data.rank,
        validUntil: p.data.validUntil,
        active: p.data.active,
      })
      .returning();
    await logAudit({
      userId: user.id,
      action: "settings.reward.create",
      entity: "reward",
      entityId: created.code,
      details: { name: created.name, pointsCost: created.pointsCost },
    });
  } catch (e) {
    const err = e as { code?: string; cause?: { code?: string } };
    if (err?.code === "23505" || err?.cause?.code === "23505") return "รหัสเมนูนี้มีอยู่แล้ว";
    throw e;
  }

  revalidatePath("/membership");
  revalidatePath("/redeem");
  revalidatePath("/member/privileges");
  return "✓ เพิ่มเมนูแลกแต้มแล้ว";
}

export async function updateRewardAction(_prev: string | null, fd: FormData): Promise<string | null> {
  let user;
  try {
    user = await requirePermission("settings.manage");
  } catch (e) {
    return (e as Error).message;
  }
  const id = Number(fd.get("id"));
  if (!id) return "ไม่พบรายการเมนู";
  const p = rewardBaseSchema.safeParse({
    name: fd.get("name"),
    pointsCost: fd.get("pointsCost"),
    memberPriceBaht: fd.get("memberPriceBaht"),
    normalPriceBaht: fd.get("normalPriceBaht"),
    rank: fd.get("rank") || 0,
    validUntil: fd.get("validUntil"),
    active: fd.get("active") === "on",
  });
  if (!p.success) return "ข้อมูลไม่ถูกต้อง: " + p.error.issues[0].message;

  const [before] = await db.select().from(rewards).where(eq(rewards.id, id));
  if (!before) return "ไม่พบรายการเมนู";

  await db
    .update(rewards)
    .set({
      name: p.data.name,
      pointsCost: p.data.pointsCost,
      memberPriceSatang: toSatang(p.data.memberPriceBaht),
      normalPriceSatang: p.data.normalPriceBaht === null ? null : toSatang(p.data.normalPriceBaht),
      rank: p.data.rank,
      validUntil: p.data.validUntil,
      active: p.data.active,
    })
    .where(eq(rewards.id, id));

  await logAudit({
    userId: user.id,
    action: "settings.reward.update",
    entity: "reward",
    entityId: before.code,
    details: { name: p.data.name, pointsCost: p.data.pointsCost, active: p.data.active },
  });
  revalidatePath("/membership");
  revalidatePath("/redeem");
  revalidatePath("/member/privileges");
  return "✓ บันทึกแล้ว";
}

export type ResetPointsCampaignState = { error?: string; ok?: string } | null;

const resetCampaignSchema = z.object({
  confirm: z.string().trim(),
  note: z.string().trim().max(150, "หมายเหตุยาวไม่เกิน 150 ตัวอักษร").optional(),
});

export async function resetPointsCampaignAction(
  _prev: ResetPointsCampaignState,
  fd: FormData,
): Promise<ResetPointsCampaignState> {
  let user;
  try {
    user = await requirePermission("settings.manage");
  } catch (e) {
    return { error: (e as Error).message };
  }

  const parsed = resetCampaignSchema.safeParse({
    confirm: String(fd.get("confirm") ?? ""),
    note: String(fd.get("note") ?? ""),
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  if (parsed.data.confirm.toUpperCase() !== "RESET") {
    return { error: "กรุณาพิมพ์คำว่า RESET เพื่อยืนยันการรีเซ็ตแต้มทั้งหมดเป็น 0" };
  }

  const result = await executePointsReset({
    mode: "manual",
    triggerSource: "manual",
    triggeredById: user.id,
    note: parsed.data.note || null,
  });

  if (result.alreadyExecuted) {
    return { ok: "ระบบได้รีเซ็ตแต้มเริ่มแคมเปญจริงไปแล้วก่อนหน้านี้" };
  }
  if (!result.executed) {
    return { error: "ไม่สามารถรีเซ็ตแต้มได้ในขณะนี้" };
  }

  revalidatePath("/membership");
  revalidatePath("/membership/approvals");
  revalidatePath("/customers");
  revalidatePath("/redeem");
  revalidatePath("/member");
  revalidatePath("/member/privileges");
  revalidatePath("/member/history");
  revalidatePath("/audit");

  const { resetMembersCount, totalPointsCleared, rejectedRequestsCount } = result.record;
  return {
    ok: `รีเซ็ตแต้มเป็น 0 เรียบร้อยแล้ว · สมาชิก ${resetMembersCount.toLocaleString()} ราย (-${totalPointsCleared.toLocaleString()} แต้ม)` +
      (rejectedRequestsCount > 0 ? ` · ยกเลิกคำขอปรับแต้มค้างอนุมัติ ${rejectedRequestsCount} รายการ` : ""),
  };
}
