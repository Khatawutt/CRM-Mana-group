import "server-only";
import { and, asc, desc, eq, gte, like, sql } from "drizzle-orm";
import { db } from "@/db";
import { customers, pointsLedger, rewards } from "@/db/schema";
import { bangkokToday, redeemBlocker } from "@/lib/membership";
import { formatBaht } from "@/lib/format";
import { ensureLaunchPointsReset } from "@/lib/points-reset";
import type { RewardOption } from "@/app/(app)/redeem/forms";

/** Poster rewards with why each one can't be redeemed right now (null = can). */
export async function rewardOptions(balance: number): Promise<RewardOption[]> {
  await ensureLaunchPointsReset();
  const today = bangkokToday();
  const rows = await db.select().from(rewards).where(eq(rewards.active, true)).orderBy(asc(rewards.rank));
  return rows.map((r) => ({
    id: r.id,
    code: r.code,
    name: r.name,
    pointsCost: r.pointsCost,
    memberPrice: formatBaht(r.memberPriceSatang),
    normalPrice: r.normalPriceSatang ? formatBaht(r.normalPriceSatang) : null,
    blocker: redeemBlocker(r, balance, today),
  }));
}

export async function pointBalance(customerId: number) {
  await ensureLaunchPointsReset();
  const [{ balance }] = await db
    .select({ balance: sql<number>`coalesce(sum(${pointsLedger.points}), 0)` })
    .from(pointsLedger)
    .where(eq(pointsLedger.customerId, customerId));
  return Number(balance);
}

/** Today's redemptions (Thai day), newest first, with whether each has been cancelled. */
export async function todaysRedemptions(branchId: number | null) {
  const start = new Date(`${bangkokToday()}T00:00:00+07:00`);
  const rows = await db
    .select({
      id: pointsLedger.id,
      points: pointsLedger.points,
      reason: pointsLedger.reason,
      branchId: pointsLedger.branchId,
      createdAt: pointsLedger.createdAt,
      customerId: customers.id,
      code: customers.code,
      firstName: customers.firstName,
      nickname: customers.nickname,
    })
    .from(pointsLedger)
    .innerJoin(customers, eq(customers.id, pointsLedger.customerId))
    .where(and(eq(pointsLedger.type, "redeem"), gte(pointsLedger.createdAt, start), branchId ? eq(pointsLedger.branchId, branchId) : undefined))
    .orderBy(desc(pointsLedger.createdAt), desc(pointsLedger.id));
  const reversed = await db
    .select({ reason: pointsLedger.reason })
    .from(pointsLedger)
    .where(and(eq(pointsLedger.type, "reverse"), gte(pointsLedger.createdAt, start), like(pointsLedger.reason, "ยกเลิกการแลก #%")));
  const cancelled = new Set(reversed.map((r) => Number(/#(\d+)/.exec(r.reason ?? "")?.[1])));
  return rows.map((r) => ({ ...r, cancelled: cancelled.has(r.id) }));
}
