import "server-only";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db, type DB } from "@/db";
import { customers, memberships, membershipTiers, transactions } from "@/db/schema";
import { REVIEW_HORIZON_DAYS, reviewTier, TIER_WINDOW_DAYS } from "@/lib/membership";

const DAY = 86_400_000;
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

/**
 * Re-evaluates every member's tier from net spend inside the 2-year window ending at `asOf`,
 * and looks REVIEW_HORIZON_DAYS ahead for members whose spend is about to roll off.
 * Pass a transaction to read inside it (used when applying, to re-check right before writing).
 */
export async function getTierReview(opts: { asOf?: Date; customerIds?: number[]; tx?: Tx } = {}) {
  const asOf = opts.asOf ?? new Date();
  const conn = opts.tx ?? db;
  const windowStart = new Date(asOf.getTime() - TIER_WINDOW_DAYS * DAY);
  const horizonStart = new Date(windowStart.getTime() + REVIEW_HORIZON_DAYS * DAY);

  const tiers = await conn.select().from(membershipTiers).orderBy(asc(membershipTiers.rank));
  const inWindow = sql`${transactions.occurredAt} <= ${asOf.toISOString()}`;
  const rows = await conn
    .select({
      customerId: memberships.customerId,
      tierId: memberships.tierId,
      tierChangedAt: memberships.tierChangedAt,
      code: customers.code,
      firstName: customers.firstName,
      lastName: customers.lastName,
      nickname: customers.nickname,
      spendNow: sql<number>`coalesce(sum(${transactions.netAmountSatang}) filter (where ${transactions.occurredAt} >= ${windowStart.toISOString()} and ${inWindow}), 0)`,
      spendAtHorizon: sql<number>`coalesce(sum(${transactions.netAmountSatang}) filter (where ${transactions.occurredAt} >= ${horizonStart.toISOString()} and ${inWindow}), 0)`,
      lastVisitAt: sql<string | null>`max(${transactions.occurredAt}) filter (where ${inWindow})`,
    })
    .from(memberships)
    .innerJoin(customers, eq(customers.id, memberships.customerId))
    .leftJoin(transactions, eq(transactions.customerId, memberships.customerId))
    .where(opts.customerIds ? inArray(memberships.customerId, opts.customerIds.length ? opts.customerIds : [-1]) : undefined)
    .groupBy(memberships.id, customers.id);

  const members = rows.map((r) => {
    const spendNow = Number(r.spendNow);
    const spendAtHorizon = Number(r.spendAtHorizon);
    return {
      ...r,
      spendNow,
      spendAtHorizon,
      lastVisitAt: r.lastVisitAt ? new Date(r.lastVisitAt) : null,
      ...reviewTier(tiers, r.tierId, spendNow, spendAtHorizon),
    };
  });

  const byName = (a: { code: string }, b: { code: string }) => a.code.localeCompare(b.code);
  return {
    asOf,
    horizon: new Date(asOf.getTime() + REVIEW_HORIZON_DAYS * DAY),
    tiers,
    members,
    upgrades: members.filter((m) => m.move === "up").sort(byName),
    downgrades: members.filter((m) => m.move === "down").sort(byName),
    // Members who keep their tier today but will drop unless they spend before the horizon.
    atRisk: members.filter((m) => m.move !== "down" && m.dropsTo).sort((a, b) => a.keepGapSatang - b.keepGapSatang),
  };
}

export type TierReviewMember = Awaited<ReturnType<typeof getTierReview>>["members"][number];

/**
 * Applies approved changes. Each item says what the reviewer saw (from → to). It is applied only if a
 * fresh re-evaluation inside the same transaction still gives exactly that change, so a stale screen,
 * a double click or a bill recorded meanwhile can never move a member to the wrong tier.
 */
export async function applyTierChanges(items: { customerId: number; fromTierId: number; toTierId: number }[]) {
  return db.transaction(async (tx) => {
    const fresh = await getTierReview({ customerIds: items.map((i) => i.customerId), tx });
    const byId = new Map(fresh.members.map((m) => [m.customerId, m]));
    const applied: { customerId: number; code: string; from: string; to: string; spendSatang: number }[] = [];
    let skipped = 0;
    for (const it of items) {
      const m = byId.get(it.customerId);
      if (!m || m.move === "same" || m.current.id !== it.fromTierId || m.target.id !== it.toTierId) {
        skipped++;
        continue;
      }
      const res = await tx
        .update(memberships)
        .set({ tierId: m.target.id, tierChangedAt: new Date() })
        .where(and(eq(memberships.customerId, m.customerId), eq(memberships.tierId, it.fromTierId)))
        .returning({ id: memberships.id });
      if (res.length === 0) {
        skipped++;
        continue;
      }
      applied.push({ customerId: m.customerId, code: m.code, from: m.current.code, to: m.target.code, spendSatang: m.spendNow });
    }
    return { applied, skipped };
  });
}
