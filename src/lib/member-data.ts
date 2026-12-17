import "server-only";
import QRCode from "qrcode";
import { and, asc, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { campaigns, coupons, membershipTiers, rewards } from "@/db/schema";
import { getCustomer } from "@/lib/customers";
import { getTierReview } from "@/lib/tier-review";
import { bangkokToday } from "@/lib/membership";
import { couponBlocker } from "@/lib/campaigns";

export async function getMemberOverview(customerId: number) {
  const data = await getCustomer(customerId);
  if (!data) return null;
  const tiers = await db.select().from(membershipTiers).orderBy(asc(membershipTiers.rank));
  const current = data.membership?.tier ?? tiers[0];
  const next = tiers.find((t) => t.rank === current.rank + 1) ?? null;
  const spend = data.stats.tierSpendSatang;
  const progress = next
    ? Math.min(1, Math.max(0, (spend - current.minSpendSatang) / Math.max(1, next.minSpendSatang - current.minSpendSatang)))
    : 1;
  // Tier the member keeps today but would lose when older spend leaves the 2-year window.
  const review = await getTierReview({ customerIds: [customerId] });
  const r = review.members[0];
  const keepTier = r && r.move === "same" && r.dropsTo
    ? { tier: r.target, dropsTo: r.dropsTo, gapSatang: r.keepGapSatang, by: review.horizon }
    : null;

  const today = bangkokToday();
  const activeCoupons = (
    await db
      .select({
        id: coupons.id,
        code: coupons.code,
        status: coupons.status,
        expiresAt: coupons.expiresAt,
        campaignName: campaigns.name,
        discountText: campaigns.discountText,
      })
      .from(coupons)
      .innerJoin(campaigns, eq(campaigns.id, coupons.campaignId))
      .where(and(eq(coupons.customerId, customerId), eq(coupons.status, "active")))
      .orderBy(desc(coupons.createdAt))
  ).filter((c) => !couponBlocker(c, today));

  const activeRewards = await db.select().from(rewards).where(eq(rewards.active, true)).orderBy(asc(rewards.pointsCost));
  const affordableCount = activeRewards.filter((rw) => data.stats.points >= rw.pointsCost).length;
  const nextReward = activeRewards.find((rw) => rw.pointsCost > data.stats.points) ?? activeRewards[activeRewards.length - 1] ?? null;

  return {
    ...data,
    keepTier,
    tiers,
    current,
    next,
    progress,
    toNextSatang: next ? Math.max(0, next.minSpendSatang - spend) : 0,
    activeCoupons,
    affordableCount,
    nextReward,
  };
}

/** QR the staff scan (or type) to find the member at the counter. Encodes only the member code. */
export async function memberQrSvg(code: string) {
  return QRCode.toString(code, {
    type: "svg",
    margin: 0,
    errorCorrectionLevel: "M",
    color: { dark: "#102D25", light: "#00000000" },
  });
}
