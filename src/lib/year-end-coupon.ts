// SEE YOU IN 2027 — fixed, branch-specific earned voucher. No points changes.
import { and, eq } from "drizzle-orm";
import type { DB } from "../db";
import { branches, campaigns, coupons } from "../db/schema";
import { couponBlocker } from "./campaigns";
import { bangkokToday } from "./membership";

export const YEAR_END_CAMPAIGN = "NY27GARDEN";
export const YEAR_END_ISSUE_DAY = "2026-12-31";
export const YEAR_END_REDEEM_FROM = "2027-01-01";
export const YEAR_END_REDEEM_UNTIL = "2027-01-31";
export const YEAR_END_ISSUE_MIN = 202600;
export const YEAR_END_REDEEM_MIN = 150000;
export const YEAR_END_DISCOUNT = 20000;

export const normalizeCouponBill = (s: string) => s.trim().toUpperCase().replace(/\s+/g, "");
export function exactMoneySatang(raw: unknown): number | null {
  if (typeof raw !== "string" || !/^\d{1,7}(?:\.\d{1,2})?$/.test(raw.trim())) return null;
  const [whole, cents = ""] = raw.trim().split(".");
  return Number(whole) * 100 + Number(cents.padEnd(2, "0"));
}

export function shouldIssueYearEndCoupon(args: {
  active: boolean; branchCode: string; amountSatang: number; occurredAt: Date; dineInConfirmed: boolean;
}): boolean {
  return args.active && args.branchCode === "GARDEN" && args.dineInConfirmed
    && bangkokToday(args.occurredAt) === YEAR_END_ISSUE_DAY && args.amountSatang >= YEAR_END_ISSUE_MIN;
}

export function yearEndCouponRedeemBlocker(args: {
  today: string; branchCode: string; amountSatang: number | null; billNo: string; noOtherPromo: boolean;
}): string | null {
  if (args.today < YEAR_END_REDEEM_FROM) return "คูปองใช้ได้ตั้งแต่ 1 ม.ค. 2570";
  if (args.today > YEAR_END_REDEEM_UNTIL) return "คูปองหมดอายุแล้ว";
  if (args.branchCode !== "GARDEN") return "คูปองใช้ได้เฉพาะ MANA Garden";
  if (!args.billNo || args.billNo.length > 40) return "กรุณากรอกเลขบิล POS";
  if (args.amountSatang === null || args.amountSatang < YEAR_END_REDEEM_MIN) return "ยอดก่อนลดต้องครบ 1,500 บาท";
  if (!args.noOtherPromo) return "กรุณายืนยันว่ารับประทานที่ร้านและไม่ใช้โปรอื่นร่วม";
  return null;
}

// Call only inside the same transaction that saved a confirmed, paid CRM visit.
// Data is copied from the inserted transaction, never independently submitted by a client.
export async function issueYearEndCouponForBill(
  tx: Pick<DB, "select" | "insert">,
  bill: { id: number; customerId: number | null; branchId: number; billNo: string; netAmountSatang: number; occurredAt: Date },
  branchCode: string,
  dineInConfirmed: boolean,
) {
  if (!bill.customerId || !shouldIssueYearEndCoupon({
    active: true, branchCode, amountSatang: bill.netAmountSatang, occurredAt: bill.occurredAt, dineInConfirmed,
  })) return null;
  const [campaign] = await tx.select().from(campaigns).where(and(
    eq(campaigns.code, YEAR_END_CAMPAIGN), eq(campaigns.active, true),
  )).limit(1);
  if (!campaign) return null;
  const code = `NY27G-${String(bill.id).padStart(7, "0")}`;
  const [issued] = await tx.insert(coupons).values({
    campaignId: campaign.id, customerId: bill.customerId, code, expiresAt: YEAR_END_REDEEM_UNTIL,
    issuedTransactionId: bill.id, issueBillKey: `${bill.branchId}:${normalizeCouponBill(bill.billNo)}`,
  }).onConflictDoNothing().returning({ code: coupons.code });
  return issued?.code ?? null;
}

// Must be called from a transaction. A row lock and the unique redemption bill
// index enforce both one use per coupon and one earned coupon per POS receipt.
export async function redeemYearEndCouponForBill(
  tx: Pick<DB, "select" | "update">,
  args: { couponId: number; branchId: number; userId: number; billNo: string; amountSatang: number | null; noOtherPromo: boolean; now: Date },
): Promise<{ error: string } | { code: string; customerId: number; campaignName: string; discountText: string }> {
  const [row] = await tx.select({
    coupon: coupons, campaignCode: campaigns.code, campaignName: campaigns.name, discountText: campaigns.discountText,
  }).from(coupons).innerJoin(campaigns, eq(coupons.campaignId, campaigns.id))
    .where(eq(coupons.id, args.couponId)).for("update");
  if (!row || row.campaignCode !== YEAR_END_CAMPAIGN || !row.coupon.issuedTransactionId) return { error: "ไม่พบคูปองจากบิลที่เข้าเงื่อนไข" };
  const today = bangkokToday(args.now);
  const invalid = couponBlocker(row.coupon, today);
  if (invalid) return { error: invalid };
  const [branch] = await tx.select({ code: branches.code }).from(branches).where(eq(branches.id, args.branchId));
  const billNo = normalizeCouponBill(args.billNo);
  const blocker = yearEndCouponRedeemBlocker({ ...args, today, branchCode: branch?.code ?? "", billNo });
  if (blocker) return { error: blocker };
  await tx.update(coupons).set({
    status: "used", usedAt: args.now, usedBranchId: args.branchId, usedById: args.userId,
    redemptionBillNo: billNo, redemptionAmountSatang: args.amountSatang,
  }).where(eq(coupons.id, args.couponId));
  return { code: row.coupon.code, customerId: row.coupon.customerId, campaignName: row.campaignName, discountText: row.discountText };
}
