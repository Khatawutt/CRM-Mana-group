import { and, desc, eq, lt, sql } from "drizzle-orm";
import type { DB } from "../db";
import {
  pointAdjustmentRequests,
  pointsCampaignResets,
  pointsLedger,
  users,
  type PointsResetSource,
} from "../db/schema";
import {
  POINTS_CAMPAIGN_KEY,
  POINTS_CAMPAIGN_START_DATE,
  isPointsTestPhase,
  POINTS_CAMPAIGN_RESET_ENABLED,
  POINTS_CAMPAIGN_BALANCE_POLICY,
} from "./points-campaign";

export type PointsResetPreview = {
  membersWithNonZeroPoints: number;
  totalPositivePoints: number;
  netPointsToClear: number;
  pendingAdjustmentRequests: number;
};

export type PointsResetRecord = typeof pointsCampaignResets.$inferSelect;

export type ExecutePointsResetOptions = {
  mode: "launch" | "manual";
  triggerSource: PointsResetSource;
  triggeredById?: number | null;
  note?: string | null;
  now?: Date;
};

/** Campaign reset is disabled by Owner decision (27 Dec 2026). No code path may clear member balances. */
export type ExecutePointsResetResult = {
  executed: false;
  alreadyExecuted: false;
  skippedBeforeLaunch: false;
  skippedDisabled: true;
  isLaunchReset: boolean;
  record: null;
  extendedRewardsCount: 0;
};

/** Preview how many members, points, and pending requests would be affected by a reset. */
export async function previewPointsResetWithDb(
  database: DB,
  opts?: { cutoffAt?: Date },
): Promise<PointsResetPreview> {
  const cutoff = opts?.cutoffAt;
  const ledgerRows = await database
    .select({
      customerId: pointsLedger.customerId,
      balance: sql<number>`coalesce(sum(${pointsLedger.points}), 0)::int`,
    })
    .from(pointsLedger)
    .where(cutoff ? lt(pointsLedger.createdAt, cutoff) : undefined)
    .groupBy(pointsLedger.customerId)
    .having(sql`coalesce(sum(${pointsLedger.points}), 0) <> 0`);

  const [{ pendingCount }] = await database
    .select({ pendingCount: sql<number>`count(*)::int` })
    .from(pointAdjustmentRequests)
    .where(
      cutoff
        ? and(eq(pointAdjustmentRequests.status, "pending"), lt(pointAdjustmentRequests.createdAt, cutoff))
        : eq(pointAdjustmentRequests.status, "pending"),
    );

  let totalPositivePoints = 0;
  let netPointsToClear = 0;
  for (const row of ledgerRows) {
    const bal = Number(row.balance);
    netPointsToClear += bal;
    if (bal > 0) totalPositivePoints += bal;
  }

  return {
    membersWithNonZeroPoints: ledgerRows.length,
    totalPositivePoints,
    netPointsToClear,
    pendingAdjustmentRequests: Number(pendingCount ?? 0),
  };
}

/**
 * Retained for compatibility with old server actions, scheduled integrations and CLI.
 * Deliberately no queries or writes, before or after the launch instant, including manual/force calls.
 * Reward validity is already extended independently by migration 0007.
 */
export async function executePointsResetWithDb(
  _database: DB,
  opts: ExecutePointsResetOptions,
): Promise<ExecutePointsResetResult> {
  return {
    executed: false,
    alreadyExecuted: false,
    skippedBeforeLaunch: false,
    skippedDisabled: true,
    isLaunchReset: opts.mode === "launch",
    record: null,
    extendedRewardsCount: 0,
  };
}

export function resetLaunchResetCache() {
  // Compatibility no-op: no automatic balance reset is armed.
}

/** The lazy launch hook cannot reset points, even on the first request after midnight. */
export async function ensureLaunchPointsResetWithDb(
  _database: DB,
  _opts?: { now?: Date; skipCache?: boolean },
): Promise<null> {
  return null;
}

/** Full campaign status for BOM management UI & API inspection. */
export async function getPointsCampaignStatusWithDb(database: DB, now = new Date()) {
  const isTesting = isPointsTestPhase(now);
  const [preview, historyRows] = await Promise.all([
    previewPointsResetWithDb(database),
    database
      .select({
        reset: pointsCampaignResets,
        triggeredByName: users.name,
      })
      .from(pointsCampaignResets)
      .leftJoin(users, eq(users.id, pointsCampaignResets.triggeredById))
      .orderBy(desc(pointsCampaignResets.executedAt))
      .limit(20),
  ]);

  const launchRecord = historyRows.find((r) => r.reset.campaignKey === POINTS_CAMPAIGN_KEY) ?? null;

  return {
    campaignKey: POINTS_CAMPAIGN_KEY,
    launchAt: POINTS_CAMPAIGN_START_DATE.toISOString(),
    isTesting,
    resetEnabled: POINTS_CAMPAIGN_RESET_ENABLED,
    balancePolicy: POINTS_CAMPAIGN_BALANCE_POLICY,
    launchResetCompleted: Boolean(launchRecord),
    launchRecord: launchRecord
      ? { ...launchRecord.reset, triggeredByName: launchRecord.triggeredByName }
      : null,
    preview,
    history: historyRows.map((r) => ({ ...r.reset, triggeredByName: r.triggeredByName })),
  };
}
