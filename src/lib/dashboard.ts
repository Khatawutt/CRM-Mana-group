import "server-only";
import { sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { listCustomers } from "@/lib/customers";
import { SEGMENTS, type SegmentKey } from "@/lib/segments";
import { averageClvSatang, campaignConversionRate, cateringWinRate, redemptionRate } from "@/lib/spec-modules";

async function rows<T>(q: SQL): Promise<T[]> {
  const r = (await db.execute(q)) as unknown as { rows?: T[] } | T[];
  return Array.isArray(r) ? r : (r.rows ?? []);
}

export const PERIODS = {
  month: "เดือนนี้",
  "30d": "30 วันล่าสุด",
  "90d": "90 วันล่าสุด",
  "365d": "12 เดือนล่าสุด",
} as const;
export type PeriodKey = keyof typeof PERIODS;

export function periodRange(p: PeriodKey, now = new Date()) {
  const end = now;
  let start: Date;
  if (p === "month") start = new Date(now.getFullYear(), now.getMonth(), 1);
  else start = new Date(now.getTime() - Number(p.replace("d", "")) * 86_400_000);
  const len = end.getTime() - start.getTime();
  return { start, end, prevStart: new Date(start.getTime() - len), prevEnd: start };
}

export async function getDashboard(opts: { branchId: number | null; period: PeriodKey }) {
  const { start, end, prevStart, prevEnd } = periodRange(opts.period);
  const bTx = opts.branchId ? sql`and t.branch_id = ${opts.branchId}` : sql``;
  const bCust = opts.branchId ? sql`and c.registered_branch_id = ${opts.branchId}` : sql``;
  const s = start.toISOString(), e = end.toISOString(), ps = prevStart.toISOString(), pe = prevEnd.toISOString();

  const [members] = await rows<{ total: number; new_in_period: number; vip: number }>(sql`
    select count(*)::int as total,
      count(*) filter (where c.created_at >= ${s} and c.created_at < ${e})::int as new_in_period,
      count(*) filter (where mt.rank >= 3)::int as vip
    from customers c
    left join memberships m on m.customer_id = c.id
    left join membership_tiers mt on mt.id = m.tier_id
    where true ${bCust}`);

  const [sales] = await rows<{ bills: number; revenue: string; total_revenue: string; walkin_bills: number; buyers: number; repeat_buyers: number }>(sql`
    with p as (
      select t.customer_id, count(*) as n from transactions t
      where t.customer_id is not null and t.occurred_at >= ${s} and t.occurred_at < ${e} ${bTx}
      group by t.customer_id
    )
    select
      (select count(*) from transactions t where t.customer_id is not null and t.occurred_at >= ${s} and t.occurred_at < ${e} ${bTx})::int as bills,
      (select coalesce(sum(t.net_amount_satang),0) from transactions t where t.customer_id is not null and t.occurred_at >= ${s} and t.occurred_at < ${e} ${bTx})::bigint as revenue,
      (select coalesce(sum(t.net_amount_satang),0) from transactions t where t.occurred_at >= ${s} and t.occurred_at < ${e} ${bTx})::bigint as total_revenue,
      (select count(*) from transactions t where t.customer_id is null and t.occurred_at >= ${s} and t.occurred_at < ${e} ${bTx})::int as walkin_bills,
      (select count(*) from p)::int as buyers,
      (select count(*) from p where p.n >= 2 or exists (
        select 1 from transactions t where t.customer_id = p.customer_id and t.occurred_at < ${s} ${bTx}))::int as repeat_buyers`);

  // Retention: customers who bought in the previous period and came back in this one.
  const [ret] = await rows<{ base: number; retained: number }>(sql`
    with prev as (
      select distinct t.customer_id from transactions t
      where t.customer_id is not null and t.occurred_at >= ${ps} and t.occurred_at < ${pe} ${bTx}
    )
    select (select count(*) from prev)::int as base,
      (select count(*) from prev where exists (
        select 1 from transactions t where t.customer_id = prev.customer_id and t.occurred_at >= ${s} and t.occurred_at < ${e} ${bTx}))::int as retained`);

  const byBranch = await rows<{ name: string; revenue: string; bills: number; customers: number }>(sql`
    select b.name, coalesce(sum(t.net_amount_satang),0)::bigint as revenue, count(t.id)::int as bills,
      count(distinct t.customer_id)::int as customers
    from branches b
    left join transactions t on t.branch_id = b.id and t.customer_id is not null and t.occurred_at >= ${s} and t.occurred_at < ${e}
    group by b.id, b.name order by b.id`);

  const monthly = await rows<{ month: string; revenue: string; customers: number }>(sql`
    select to_char(date_trunc('month', t.occurred_at at time zone 'Asia/Bangkok'), 'YYYY-MM') as month,
      coalesce(sum(t.net_amount_satang),0)::bigint as revenue, count(distinct t.customer_id)::int as customers
    from transactions t
    where t.customer_id is not null and t.occurred_at >= date_trunc('month', now()) - interval '5 months' ${bTx}
    group by 1 order by 1`);

  const all = await listCustomers({});
  const scoped = opts.branchId ? all.filter((c) => c.preferredBranchId === opts.branchId) : all;
  const segments = SEGMENTS.map((sg) => ({ ...sg, count: scoped.filter((c) => c.segment === sg.key).length }));
  const tiers = Object.entries(
    scoped.reduce<Record<string, number>>((acc, c) => ((acc[c.tierName ?? "—"] = (acc[c.tierName ?? "—"] ?? 0) + 1), acc), {}),
  );

  const [campStats] = await rows<{
    active_campaigns: number;
    coupons_issued: number;
    coupons_used: number;
    campaign_recipients: number;
    campaign_converted: number;
  }>(sql`
    select
      (select count(*) from campaigns where active = true)::int as active_campaigns,
      (select count(*) from coupons)::int as coupons_issued,
      (select count(*) from coupons where status = 'used')::int as coupons_used,
      (select count(distinct customer_id) from coupons)::int as campaign_recipients,
      (select count(distinct cp.customer_id) from coupons cp
        where cp.status = 'used' or exists (
          select 1 from transactions t where t.customer_id = cp.customer_id and t.occurred_at >= cp.created_at
        ))::int as campaign_converted`);

  const [intelStats] = await rows<{ won: number; lost: number; avg_rating: string | null; fb_count: number; total_lifetime_rev: string; paying_members: number }>(sql`
    select
      (select count(*) from event_leads where status = 'won')::int as won,
      (select count(*) from event_leads where status = 'lost')::int as lost,
      (select avg(rating)::numeric(3,1) from feedback) as avg_rating,
      (select count(*) from feedback)::int as fb_count,
      (select coalesce(sum(net_amount_satang), 0) from transactions where customer_id is not null)::bigint as total_lifetime_rev,
      (select count(distinct customer_id) from transactions where customer_id is not null)::int as paying_members`);

  const revenue = Number(sales.revenue);
  const totalRevenue = Number(sales.total_revenue);
  const couponsIssued = campStats?.coupons_issued ?? 0;
  const couponsUsed = campStats?.coupons_used ?? 0;
  return {
    range: { start, end },
    totalMembers: members.total,
    newCustomers: members.new_in_period,
    vipCustomers: members.vip,
    memberRevenueSatang: revenue,
    totalRevenueSatang: totalRevenue,
    memberRevenueShare: sales.walkin_bills > 0 && totalRevenue > 0 ? revenue / totalRevenue : null,
    memberBills: sales.bills,
    avgSpendSatang: sales.bills ? Math.round(revenue / sales.bills) : 0,
    activeCustomers: sales.buyers,
    repeatRate: sales.buyers ? sales.repeat_buyers / sales.buyers : null,
    retention: ret.base ? ret.retained / ret.base : null,
    retentionBase: ret.base,
    byBranch: byBranch.map((b) => ({ ...b, revenue: Number(b.revenue) })),
    monthly: monthly.map((m) => ({ ...m, revenue: Number(m.revenue) })),
    segments,
    tiers,
    campaigns: {
      active: campStats?.active_campaigns ?? 0,
      issued: couponsIssued,
      used: couponsUsed,
    },
    intelligence: {
      avgClvSatang: averageClvSatang(Number(intelStats?.total_lifetime_rev ?? 0), intelStats?.paying_members ?? 0),
      redemptionRate: redemptionRate(couponsUsed, couponsIssued),
      campaignConversion: campaignConversionRate(campStats?.campaign_converted ?? 0, campStats?.campaign_recipients ?? 0),
      campaignRecipients: campStats?.campaign_recipients ?? 0,
      campaignConverted: campStats?.campaign_converted ?? 0,
      cateringWinRate: cateringWinRate(intelStats?.won ?? 0, intelStats?.lost ?? 0),
      avgRating: intelStats?.avg_rating ? Number(intelStats.avg_rating) : null,
      feedbackCount: intelStats?.fb_count ?? 0,
    },
    atRisk: scoped
      .filter((c) => c.segment === "at_risk" && c.totalSatang > 0)
      .sort((a, b) => b.totalSatang - a.totalSatang)
      .slice(0, 8),
  };
}

export type SegmentCount = { key: SegmentKey; count: number };
