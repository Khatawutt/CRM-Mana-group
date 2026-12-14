import { segmentLabel, type SegmentKey } from "@/lib/segments";

const TIER_STYLE: Record<string, string> = {
  MEMBER: "bg-emerald-50 text-emerald",
  SILVER: "bg-zinc-100 text-zinc-700",
  GOLD: "bg-champagne-100 text-champagne-700",
  SIGNATURE: "bg-emerald text-champagne",
};

export function TierChip({ code, name }: { code: string | null; name: string | null }) {
  if (!code) return <span className="text-muted">—</span>;
  return <span className={`chip ${TIER_STYLE[code] ?? "bg-zinc-100"}`}>{(name ?? code).replace("MANA ", "")}</span>;
}

const SEG_STYLE: Record<SegmentKey, string> = {
  new: "bg-sky-50 text-sky-800",
  returning: "bg-emerald-50 text-emerald",
  regular: "bg-emerald-50 text-emerald-700",
  vip: "bg-champagne-100 text-champagne-700",
  at_risk: "bg-amber-50 text-amber-800",
  lost: "bg-rose-50 text-rose-800",
  corporate: "bg-indigo-50 text-indigo-800",
  no_visit: "bg-zinc-100 text-zinc-600",
};

export function SegmentChip({ segment }: { segment: SegmentKey }) {
  return <span className={`chip ${SEG_STYLE[segment]}`}>{segmentLabel(segment).label}</span>;
}
