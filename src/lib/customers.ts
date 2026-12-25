import "server-only";
import { and, desc, eq, ilike, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { QueryBuilder } from "drizzle-orm/pg-core";
import {
  customers,
  customerConsents,
  customerNotes,
  customerTags,
  memberships,
  membershipTiers,
  pointsLedger,
  reservations,
  transactions,
  users,
} from "@/db/schema";
import { segmentOf } from "@/lib/segments";
import { normalizePhone } from "@/lib/format";
import { ensureLaunchPointsReset } from "@/lib/points-reset";

const n = (v: unknown) => Number(v ?? 0);
const d = (v: unknown) => (v ? new Date(v as string) : null);

// Subqueries are built with a connection-free QueryBuilder so importing this module never opens the DB.
const qb = new QueryBuilder();

/** Per-customer spending stats from transactions. */
export const customerStats = qb
  .select({
    customerId: transactions.customerId,
    visits: sql<number>`count(*)`.as("visits"),
    visits90d: sql<number>`count(*) filter (where ${transactions.occurredAt} >= now() - interval '90 days')`.as("visits_90d"),
    totalSatang: sql<number>`coalesce(sum(${transactions.netAmountSatang}), 0)`.as("total_satang"),
    tierSpendSatang: sql<number>`coalesce(sum(${transactions.netAmountSatang}) filter (where ${transactions.occurredAt} >= now() - interval '730 days'), 0)` /* = TIER_WINDOW_DAYS */.as("tier_spend_satang"),
    lastVisitAt: sql<string>`max(${transactions.occurredAt})`.as("last_visit_at"),
  })
  .from(transactions)
  .groupBy(transactions.customerId)
  .as("stats");

const pointBalances = qb
  .select({
    customerId: pointsLedger.customerId,
    balance: sql<number>`coalesce(sum(${pointsLedger.points}), 0)`.as("balance"),
  })
  .from(pointsLedger)
  .groupBy(pointsLedger.customerId)
  .as("pts");

export type CustomerRow = Awaited<ReturnType<typeof listCustomers>>[number];

export async function listCustomers(opts: { q?: string; limit?: number }) {
  await ensureLaunchPointsReset();
  const q = opts.q?.trim();
  const phoneDigits = q ? normalizePhone(q) : "";
  const where = q
    ? or(
        ilike(customers.firstName, `%${q}%`),
        ilike(customers.lastName, `%${q}%`),
        ilike(customers.nickname, `%${q}%`),
        ilike(customers.code, `%${q}%`),
        ilike(customers.companyName, `%${q}%`),
        phoneDigits.length >= 3 ? ilike(customers.phone, `%${phoneDigits}%`) : undefined,
      )
    : undefined;

  const rows = await db
    .select({
      id: customers.id,
      code: customers.code,
      firstName: customers.firstName,
      lastName: customers.lastName,
      nickname: customers.nickname,
      phone: customers.phone,
      isCorporate: customers.isCorporate,
      preferredBranchId: customers.preferredBranchId,
      createdAt: customers.createdAt,
      tierCode: membershipTiers.code,
      tierName: membershipTiers.name,
      tierRank: membershipTiers.rank,
      visits: customerStats.visits,
      visits90d: customerStats.visits90d,
      totalSatang: customerStats.totalSatang,
      lastVisitAt: customerStats.lastVisitAt,
      points: pointBalances.balance,
    })
    .from(customers)
    .leftJoin(memberships, eq(memberships.customerId, customers.id))
    .leftJoin(membershipTiers, eq(membershipTiers.id, memberships.tierId))
    .leftJoin(customerStats, eq(customerStats.customerId, customers.id))
    .leftJoin(pointBalances, eq(pointBalances.customerId, customers.id))
    .where(where)
    .orderBy(desc(customers.createdAt))
    .limit(opts.limit ?? 1000);

  return rows.map((r) => {
    const base = {
      ...r,
      visits: n(r.visits),
      visits90d: n(r.visits90d),
      totalSatang: n(r.totalSatang),
      points: n(r.points),
      tierRank: n(r.tierRank) || 1,
      lastVisitAt: d(r.lastVisitAt),
    };
    return { ...base, segment: segmentOf(base) };
  });
}

export async function getCustomer(id: number) {
  await ensureLaunchPointsReset();
  const [c] = await db.select().from(customers).where(eq(customers.id, id));
  if (!c) return null;
  const [m] = await db
    .select({ tier: membershipTiers, joinedAt: memberships.joinedAt, tierChangedAt: memberships.tierChangedAt })
    .from(memberships)
    .innerJoin(membershipTiers, eq(membershipTiers.id, memberships.tierId))
    .where(eq(memberships.customerId, id));
  const [stats] = await db.select().from(customerStats).where(eq(customerStats.customerId, id));
  const [pts] = await db.select().from(pointBalances).where(eq(pointBalances.customerId, id));
  const txs = await db
    .select()
    .from(transactions)
    .where(eq(transactions.customerId, id))
    .orderBy(desc(transactions.occurredAt))
    .limit(50);
  const ledger = await db
    .select()
    .from(pointsLedger)
    .where(eq(pointsLedger.customerId, id))
    .orderBy(desc(pointsLedger.createdAt), desc(pointsLedger.id))
    .limit(50);
  const consents = await currentConsents(id);
  const [tags, notes, memberReservations] = await Promise.all([
    db
      .select({ id: customerTags.id, tag: customerTags.tag, createdAt: customerTags.createdAt })
      .from(customerTags)
      .where(eq(customerTags.customerId, id))
      .orderBy(customerTags.tag),
    db
      .select({
        id: customerNotes.id,
        note: customerNotes.note,
        createdAt: customerNotes.createdAt,
        authorName: users.name,
      })
      .from(customerNotes)
      .leftJoin(users, eq(users.id, customerNotes.createdById))
      .where(eq(customerNotes.customerId, id))
      .orderBy(desc(customerNotes.createdAt), desc(customerNotes.id))
      .limit(30),
    db
      .select()
      .from(reservations)
      .where(eq(reservations.customerId, id))
      .orderBy(desc(reservations.reservedFor))
      .limit(20),
  ]);

  const visits = n(stats?.visits);
  const s = {
    visits,
    visits90d: n(stats?.visits90d),
    totalSatang: n(stats?.totalSatang),
    tierSpendSatang: n(stats?.tierSpendSatang),
    lastVisitAt: d(stats?.lastVisitAt),
    avgSatang: visits ? Math.round(n(stats?.totalSatang) / visits) : 0,
    points: n(pts?.balance),
  };
  const segment = segmentOf({ ...s, tierRank: m?.tier.rank ?? 1, isCorporate: c.isCorporate });
  return {
    customer: c,
    membership: m ?? null,
    stats: s,
    segment,
    transactions: txs,
    ledger,
    consents,
    tags,
    notes,
    reservations: memberReservations,
  };
}

/** Latest consent state per type. */
export async function currentConsents(customerId: number) {
  const rows = await db
    .select()
    .from(customerConsents)
    .where(eq(customerConsents.customerId, customerId))
    .orderBy(desc(customerConsents.createdAt), desc(customerConsents.id));
  const latest = new Map<string, (typeof rows)[number]>();
  for (const r of rows) if (!latest.has(r.type)) latest.set(r.type, r);
  return {
    privacy: latest.get("privacy_notice") ?? null,
    marketing: latest.get("marketing") ?? null,
    history: rows,
  };
}

export async function findByPhone(phoneDigits: string) {
  const [c] = await db
    .select({ id: customers.id, code: customers.code, firstName: customers.firstName, lastName: customers.lastName })
    .from(customers)
    .where(and(eq(customers.phone, phoneDigits)));
  return c ?? null;
}
