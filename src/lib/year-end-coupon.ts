// SEE YOU IN 2027 — fixed, branch-specific earned voucher. No points changes.
import { and, eq, sql } from "drizzle-orm";
import type { DB } from "../db";
import { branches, campaigns, coupons } from "../db/schema";
import { couponBlocker } from "./campaigns";
import { bangkokToday } from "./membership";

export const YEAR_END_CAMPAIGN = "NY27RATCH";
export const LEGACY_YEAR_END_CAMPAIGN = "NY27GARDEN";
export const YEAR_END_ISSUE_DAY = "2026-12-31";
export const YEAR_END_REDEEM_FROM = "2027-01-01";
export const YEAR_END_REDEEM_UNTIL = "2027-01-31";
export const YEAR_END_ISSUE_MIN = 202600;
export const YEAR_END_REDEEM_MIN = 150000;
export const YEAR_END_DISCOUNT = 10000;

export const normalizeCouponBill = (s: string) => s.trim().toUpperCase().replace(/\s+/g, "");
export function exactMoneySatang(raw: unknown): number | null {
  if (typeof raw !== "string" || !/^\d{1,7}(?:\.\d{1,2})?$/.test(raw.trim())) return null;
  const [whole, cents = ""] = raw.trim().split(".");
  return Number(whole) * 100 + Number(cents.padEnd(2, "0"));
}

export function shouldIssueYearEndCoupon(args: {
  active: boolean; branchCode: string; amountSatang: number; occurredAt: Date; dineInConfirmed: boolean;
}): boolean {
  return args.active && args.branchCode === "RATCHAYOTHIN" && args.dineInConfirmed
    && bangkokToday(args.occurredAt) === YEAR_END_ISSUE_DAY && args.amountSatang >= YEAR_END_ISSUE_MIN;
}

export function yearEndCouponRedeemBlocker(args: {
  today: string; branchCode: string; amountSatang: number | null; billNo: string; noOtherPromo: boolean;
}): string | null {
  if (args.today < YEAR_END_REDEEM_FROM) return "คูปองใช้ได้ตั้งแต่ 1 ม.ค. 2570";
  if (args.today > YEAR_END_REDEEM_UNTIL) return "คูปองหมดอายุแล้ว";
  if (args.branchCode !== "RATCHAYOTHIN") return "คูปองใช้ได้เฉพาะ MANA Ratchayothin";
  if (!args.billNo || args.billNo.length > 40) return "กรุณากรอกเลขบิล POS";
  if (args.amountSatang === null || args.amountSatang < YEAR_END_REDEEM_MIN) return "ยอดก่อนลดต้องครบ 1,500 บาท";
  if (!args.noOtherPromo) return "กรุณายืนยันว่ารับประทานที่ร้านและไม่ใช้โปรอื่นร่วม";
  return null;
}

// One voucher for each complete THB 2,026 tranche of the same paid receipt.
export function yearEndCouponCount(amountSatang: number): number {
  return Number.isSafeInteger(amountSatang) && amountSatang >= YEAR_END_ISSUE_MIN
    ? Math.floor(amountSatang / YEAR_END_ISSUE_MIN) : 0;
}

// Call only inside the same transaction that saved a confirmed, paid CRM visit.
// Data is copied from the inserted transaction, never independently submitted by a client.
export async function issueYearEndCouponForBill(
  tx: Pick<DB, "select" | "insert" | "execute">,
  bill: { id: number; customerId: number | null; branchId: number; billNo: string; netAmountSatang: number; occurredAt: Date },
  branchCode: string,
  dineInConfirmed: boolean,
) {
  if (!bill.customerId || !shouldIssueYearEndCoupon({
    active: true, branchCode, amountSatang: bill.netAmountSatang, occurredAt: bill.occurredAt, dineInConfirmed,
  })) return [];
  const [campaign] = await tx.select().from(campaigns).where(and(
    eq(campaigns.code, YEAR_END_CAMPAIGN), eq(campaigns.active, true),
  )).limit(1);
  if (!campaign) return [];
  const key = `${bill.branchId}:${normalizeCouponBill(bill.billNo)}`;
  // Serialize normalized receipt keys; case/spacing variants cannot earn extra coupons.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${key}))`);
  const [prior] = await tx.select({ id: coupons.id }).from(coupons)
    .where(eq(coupons.issueBillKey, key)).limit(1);
  if (prior) return [];
  const count = yearEndCouponCount(bill.netAmountSatang);
  if (!count) return [];
  const customerId = bill.customerId;
  const issued = await tx.insert(coupons).values(Array.from({ length: count }, (_, i) => ({
    campaignId: campaign.id, customerId, code: `NY27R-${String(bill.id).padStart(7, "0")}-${i + 1}`,
    expiresAt: YEAR_END_REDEEM_UNTIL, issuedTransactionId: bill.id, issueBillKey: key, issueCouponOrdinal: i + 1,
  }))).returning({ code: coupons.code });
  return issued.map(c => c.code);
}

// Must be called from a transaction. A row lock and the unique redemption bill
// index enforce both one use per coupon and one coupon redeemed per POS receipt.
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
