// Pure membership rules. Values come from the membership_tiers / rewards tables
// (configurable by BOM), so nothing here is hard-wired into the app logic.

/** Tier is decided by net spending within this window (poster: "ภายใน 2 ปี"). */
export const TIER_WINDOW_DAYS = 730;

export type TierRule = {
  id: number;
  code: string;
  rank: number;
  minSpendSatang: number;
  satangPerPoint: number;
};

/** Highest tier whose spending threshold (within TIER_WINDOW_DAYS) is met. */
export function pickTier<T extends TierRule>(tiers: T[], tierSpendSatang: number): T {
  const sorted = [...tiers].sort((a, b) => a.rank - b.rank);
  let current = sorted[0];
  for (const t of sorted) if (tierSpendSatang >= t.minSpendSatang) current = t;
  return current;
}

/** Points for one bill: 1 point per full `satangPerPoint` spent (poster: 25 THB = 1 point), rounded down. */
export function pointsForBill(netAmountSatang: number, tier: Pick<TierRule, "satangPerPoint">) {
  if (netAmountSatang <= 0 || tier.satangPerPoint <= 0) return 0;
  return Math.floor(netAmountSatang / tier.satangPerPoint);
}

/** MANA Membership program as published on the current poster. */
export const MANA_TIERS = [
  { code: "LAVENDER", name: "LAVENDER", subtitle: "ยอดใช้จ่าย 0 – 19,999 บาท ภายใน 2 ปี", rank: 1, minSpendSatang: 0, satangPerPoint: 2_500, benefits: "สะสม 1 แต้มทุกการใช้จ่าย 25 บาท · แลกซื้อเมนูพิเศษด้วยแต้ม", approved: true },
  { code: "OLIVE", name: "OLIVE", subtitle: "ยอดใช้จ่าย 20,000 – 49,999 บาท ภายใน 2 ปี", rank: 2, minSpendSatang: 2_000_000, satangPerPoint: 2_500, benefits: "สะสม 1 แต้มทุกการใช้จ่าย 25 บาท · แลกซื้อเมนูพิเศษด้วยแต้ม", approved: true },
  { code: "SAGE", name: "SAGE", subtitle: "ยอดใช้จ่าย 50,000 บาทขึ้นไป ภายใน 2 ปี", rank: 3, minSpendSatang: 5_000_000, satangPerPoint: 2_500, benefits: "สะสม 1 แต้มทุกการใช้จ่าย 25 บาท · แลกซื้อเมนูพิเศษด้วยแต้ม", approved: true },
];

/** Point redemption menu from the poster (แลกซื้อในราคาพิเศษ), valid until 31 Dec 2026 (2569). */
export const MANA_REWARDS = [
  { code: "R100", name: "Ice Americano", pointsCost: 100, memberPriceSatang: 4_000, normalPriceSatang: 8_000 },
  { code: "R200", name: "Banoffee", pointsCost: 200, memberPriceSatang: 5_000, normalPriceSatang: 12_900 },
  { code: "R300", name: "French Fries", pointsCost: 300, memberPriceSatang: 5_000, normalPriceSatang: 8_900 },
  { code: "R400", name: "Toast Tomatoes", pointsCost: 400, memberPriceSatang: 6_000, normalPriceSatang: 18_900 },
  { code: "R500", name: "Spaghetti with Dried Chili, Bacon & German Sausage", pointsCost: 500, memberPriceSatang: 7_000, normalPriceSatang: 17_900 },
].map((r, i) => ({ ...r, rank: i + 1, validUntil: "2026-12-31" }));

// ── Tier review (periodic re-evaluation) ─────────────────────────
// Upgrades happen at once when a bill is recorded. Downgrades never happen on their
// own: spend older than TIER_WINDOW_DAYS rolls out of the window, and a BOM reviews
// and approves the resulting changes. The review also looks ahead so the team can
// reach members whose tier is about to drop.

export const REVIEW_HORIZON_DAYS = 30;

export type TierReview<T extends TierRule> = {
  current: T;
  /** Tier the member qualifies for today. */
  target: T;
  move: "up" | "down" | "same";
  /** Tier the member would qualify for at the horizon if they spend nothing more (only when lower than today's target). */
  dropsTo: T | null;
  /** Spend needed before the horizon to keep today's target tier (0 when not at risk). */
  keepGapSatang: number;
};

export function reviewTier<T extends TierRule>(
  tiers: T[],
  currentTierId: number,
  spendNowSatang: number,
  spendAtHorizonSatang: number,
): TierReview<T> {
  const sorted = [...tiers].sort((a, b) => a.rank - b.rank);
  const current = sorted.find((t) => t.id === currentTierId) ?? sorted[0];
  const rawTarget = pickTier(sorted, spendNowSatang);
  // Soft landing: downgrades step down by at most 1 tier per review (e.g. SAGE → OLIVE).
  const target =
    rawTarget.rank < current.rank
      ? (sorted.find((t) => t.rank === current.rank - 1) ?? rawTarget)
      : rawTarget;
  const rawLater = pickTier(sorted, spendAtHorizonSatang);
  const later =
    rawLater.rank < target.rank
      ? (sorted.find((t) => t.rank === target.rank - 1) ?? rawLater)
      : rawLater;
  const move = target.rank > current.rank ? "up" : target.rank < current.rank ? "down" : "same";
  const atRisk = later.rank < target.rank;
  return {
    current,
    target,
    move,
    dropsTo: atRisk ? later : null,
    keepGapSatang: atRisk ? target.minSpendSatang - spendAtHorizonSatang : 0,
  };
}

// ── Point redemption at the counter (Phase 2) ───────────────────
// A redemption spends points through a negative "redeem" ledger row. The customer
// then pays the member price for the item at the POS (the CRM does not take payment).

export type RedeemableReward = {
  pointsCost: number;
  active: boolean;
  /** YYYY-MM-DD, inclusive. null = no end date. */
  validUntil: string | null;
};

/** Why a reward cannot be redeemed now, or null when it can. `today` is YYYY-MM-DD (Bangkok). */
export function redeemBlocker(reward: RedeemableReward, balance: number, today: string): string | null {
  if (!reward.active) return "รายการนี้ปิดการแลกแล้ว";
  if (reward.validUntil && today > reward.validUntil) return "รายการนี้หมดเขตแลกแล้ว";
  if (reward.pointsCost <= 0) return "ตั้งค่าแต้มของรายการนี้ไม่ถูกต้อง";
  if (balance < reward.pointsCost) return `แต้มไม่พอ (มี ${balance} ต้องใช้ ${reward.pointsCost} ขาดอีก ${reward.pointsCost - balance})`;
  return null;
}

/** Today's date in Thailand as YYYY-MM-DD (promotion end dates are Thai calendar days). */
export function bangkokToday(now = new Date()) {
  return new Date(now.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
}

/** A same-day redemption can be cancelled (wrong item / customer changed mind) by a supervisor or BOM. */
export function canReverseRedemption(redeemedAt: Date, now = new Date()) {
  return bangkokToday(redeemedAt) === bangkokToday(now);
}
