import type { CampaignType, CouponStatus } from "../db/schema";

export const CAMPAIGN_TYPE_LABEL: Record<CampaignType, string> = {
  birthday: "วันเกิด (Birthday)",
  at_risk: "ดึงลูกค้ากลับ (At-Risk)",
  vip: "สิทธิพิเศษ VIP",
  general: "แคมเปญทั่วไป",
};

export type RedeemableCoupon = {
  status: CouponStatus;
  /** YYYY-MM-DD inclusive, null = no expiry */
  expiresAt: string | null;
};

/** Why a coupon cannot be redeemed right now, or null if valid. `today` is YYYY-MM-DD (Bangkok). */
export function couponBlocker(coupon: RedeemableCoupon, today: string): string | null {
  if (coupon.status === "used") return "คูปองนี้ถูกใช้ไปแล้ว";
  if (coupon.status === "expired") return "คูปองนี้หมดอายุแล้ว";
  if (coupon.expiresAt && today > coupon.expiresAt) return "คูปองนี้หมดอายุแล้ว";
  return null;
}

/** Deterministic readable coupon code per campaign + customer. */
export function generateCouponCode(campaignCode: string, customerId: number) {
  const prefix = campaignCode.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8) || "CPN";
  return `${prefix}-${String(customerId).padStart(5, "0")}`;
}
