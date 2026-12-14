// Pure membership rules. Values come from the membership_tiers table (configurable),
// so nothing here hard-codes discounts, thresholds or earn rates.

export type TierRule = {
  id: number;
  code: string;
  rank: number;
  minSpend12mSatang: number;
  pointsPer100BahtX100: number;
};

/** Highest tier whose 12-month spending threshold is met. */
export function pickTier<T extends TierRule>(tiers: T[], spend12mSatang: number): T {
  const sorted = [...tiers].sort((a, b) => a.rank - b.rank);
  let current = sorted[0];
  for (const t of sorted) if (spend12mSatang >= t.minSpend12mSatang) current = t;
  return current;
}

/** Points for one bill: whole 100-THB blocks × tier rate, rounded down. */
export function pointsForBill(netAmountSatang: number, tier: Pick<TierRule, "pointsPer100BahtX100">) {
  if (netAmountSatang <= 0 || tier.pointsPer100BahtX100 <= 0) return 0;
  const blocks = Math.floor(netAmountSatang / 10_000);
  return Math.floor((blocks * tier.pointsPer100BahtX100) / 100);
}

/** Placeholder values for development only — must be approved after Food Cost / GP review. */
export const DEMO_TIERS = [
  { code: "MEMBER", name: "MANA MEMBER", subtitle: "Entry Membership", rank: 1, minSpend12mSatang: 0, pointsPer100BahtX100: 100, benefits: "สิทธิสมาชิกและข่าวสารจาก MANA" },
  { code: "SILVER", name: "MANA SILVER", subtitle: "Preferred Membership", rank: 2, minSpend12mSatang: 1_000_000, pointsPer100BahtX100: 125, benefits: "สิทธิพิเศษสำหรับลูกค้าที่กลับมาใช้บริการ" },
  { code: "GOLD", name: "MANA GOLD", subtitle: "Premium Membership", rank: 3, minSpend12mSatang: 3_000_000, pointsPer100BahtX100: 150, benefits: "สิทธิพิเศษตามระดับสมาชิก" },
  { code: "SIGNATURE", name: "MANA SIGNATURE", subtitle: "Exclusive Membership", rank: 4, minSpend12mSatang: 8_000_000, pointsPer100BahtX100: 200, benefits: "การดูแลลูกค้าแบบ Exclusive" },
];
