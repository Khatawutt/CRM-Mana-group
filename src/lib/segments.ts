// Customer segmentation (RFM-lite). Thresholds are development defaults and should be
// re-tuned from real MANA data before go-live.

export const SEGMENT_RULES = {
  atRiskDays: 45, // no visit for 45+ days
  lostDays: 90, // no visit for 90+ days
  regularVisits90d: 3, // 3+ visits in the last 90 days
  vipTierRank: 3, // SAGE (top tier)
};

export const SEGMENTS = [
  { key: "new", label: "New Customer", th: "มาครั้งแรก" },
  { key: "returning", label: "Returning", th: "กลับมาซ้ำ" },
  { key: "regular", label: "Regular", th: "ลูกค้าประจำ" },
  { key: "vip", label: "VIP", th: "ใช้จ่ายสูง" },
  { key: "at_risk", label: "At Risk", th: "เริ่มห่างหาย" },
  { key: "lost", label: "Lost", th: "ไม่กลับมานาน" },
  { key: "corporate", label: "Corporate", th: "ลูกค้าองค์กร" },
  { key: "no_visit", label: "No Visit Yet", th: "ยังไม่มีการใช้บริการ" },
] as const;

export type SegmentKey = (typeof SEGMENTS)[number]["key"];

export type SegmentInput = {
  visits: number;
  visits90d: number;
  lastVisitAt: Date | null;
  tierRank: number;
  isCorporate: boolean;
};

export function segmentOf(c: SegmentInput, now = new Date()): SegmentKey {
  if (c.isCorporate) return "corporate";
  if (!c.lastVisitAt || c.visits === 0) return "no_visit";
  const days = (now.getTime() - c.lastVisitAt.getTime()) / 86_400_000;
  if (days >= SEGMENT_RULES.lostDays) return "lost";
  if (days >= SEGMENT_RULES.atRiskDays) return "at_risk";
  if (c.tierRank >= SEGMENT_RULES.vipTierRank) return "vip";
  if (c.visits90d >= SEGMENT_RULES.regularVisits90d) return "regular";
  if (c.visits >= 2) return "returning";
  return "new";
}

export const segmentLabel = (k: SegmentKey) => SEGMENTS.find((s) => s.key === k)!;
