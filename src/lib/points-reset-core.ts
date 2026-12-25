import { randomBytes } from "node:crypto";
import { and, desc, eq, inArray, lt, sql } from "drizzle-orm";
import type { DB } from "../db";
import {
  auditLogs,
  pointAdjustmentRequests,
  pointsCampaignResets,
  pointsLedger,
  rewards,
  users,
  type PointsResetSource,
} from "../db/schema";
import {
  DEFAULT_POSTER_REWARD_CODES,
  LEGACY_REWARDS_VALID_UNTIL,
  POINTS_CAMPAIGN_KEY,
  POINTS_CAMPAIGN_REWARDS_VALID_UNTIL,
  POINTS_CAMPAIGN_START_DATE,
  POINTS_MANUAL_RESET_LEDGER_REASON,
  POINTS_RESET_LEDGER_REASON,
  POINTS_RESET_REQUEST_NOTE,
  isPointsTestPhase,
} from "./points-campaign";

const INSERT_CHUNK_SIZE = 500;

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

export type ExecutePointsResetResult =
  | {
      executed: true;
      alreadyExecuted: false;
      skippedBeforeLaunch: false;
      isLaunchReset: boolean;
      record: PointsResetRecord;
      extendedRewardsCount: number;
    }
  | {
      executed: false;
      alreadyExecuted: true;
      skippedBeforeLaunch: false;
      isLaunchReset: true;
      record: PointsResetRecord | null;
      extendedRewardsCount: 0;
    }
  | {
      executed: false;
      alreadyExecuted: false;
      skippedBeforeLaunch: true;
      isLaunchReset: true;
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
 * Atomically resets member point balances to 0 via append-only `points_ledger` adjustment rows,
 * rejects pending point adjustment requests, extends legacy default poster rewards (2026 -> 2027),
 * and records both `points_campaign_resets` and `audit_logs`.
 *
 * - `mode: "launch"` uses the fixed campaign key (`mana-crm-launch-2027-01-01`) and cutoff
 *   `2027-01-01T00:00:00+07:00`, so it runs at most once and NEVER wipes points earned on/after launch.
 * - `mode: "manual"` delegates to `"launch"` if launch has already arrived and not yet run;
 *   otherwise (e.g. BOM resetting during the test phase) it resets all current balances while
 *   keeping the scheduled 1/1/2570 launch reset armed.
 */
export async function executePointsResetWithDb(
  database: DB,
  opts: ExecutePointsResetOptions,
): Promise<ExecutePointsResetResult> {
  const now = opts.now ?? new Date();
  const noteTrimmed = opts.note?.trim() || null;

  if (opts.mode === "launch" && isPointsTestPhase(now)) {
    return {
      executed: false,
      alreadyExecuted: false,
      skippedBeforeLaunch: true,
      isLaunchReset: true,
      record: null,
      extendedRewardsCount: 0,
    };
  }

  // On/after 1/1/2570, the official launch reset may execute at most once (with cutoff at 1/1/2570 00:00 +07:00).
  // Once executed, manual mode MUST NEVER wipe real post-launch customer points — return idempotent alreadyExecuted.
  let isLaunchReset = opts.mode === "launch";
  if (opts.mode === "manual" && !isPointsTestPhase(now)) {
    const [existingLaunch] = await database
      .select()
      .from(pointsCampaignResets)
      .where(eq(pointsCampaignResets.campaignKey, POINTS_CAMPAIGN_KEY))
      .limit(1);
    if (existingLaunch) {
      return {
        executed: false,
        alreadyExecuted: true,
        skippedBeforeLaunch: false,
        isLaunchReset: true,
        record: existingLaunch,
        extendedRewardsCount: 0,
      };
    }
    isLaunchReset = true;
  }

  const campaignKey = isLaunchReset
    ? POINTS_CAMPAIGN_KEY
    : `manual-${now.toISOString()}-${randomBytes(4).toString("hex")}`;
  const cutoffAt = isLaunchReset ? POINTS_CAMPAIGN_START_DATE : now;
  const baseReason = isLaunchReset ? POINTS_RESET_LEDGER_REASON : POINTS_MANUAL_RESET_LEDGER_REASON;
  const ledgerReason = noteTrimmed ? `${baseReason} · ${noteTrimmed}` : baseReason;

  return database.transaction(async (tx) => {
    // 1. Atomic idempotency gate: concurrent launch resets serialize on the PK index here.
    const [claimed] = await tx
      .insert(pointsCampaignResets)
      .values({
        campaignKey,
        cutoffAt,
        triggerSource: opts.triggerSource,
        triggeredById: opts.triggeredById ?? null,
        executedAt: now,
        note: noteTrimmed,
      })
      .onConflictDoNothing({ target: pointsCampaignResets.campaignKey })
      .returning();

    if (!claimed) {
      const [existing] = await tx
        .select()
        .from(pointsCampaignResets)
        .where(eq(pointsCampaignResets.campaignKey, campaignKey))
        .limit(1);
      return {
        executed: false as const,
        alreadyExecuted: true as const,
        skippedBeforeLaunch: false as const,
        isLaunchReset: true as const,
        record: existing ?? null,
        extendedRewardsCount: 0 as const,
      };
    }

    // 2. Serialize against concurrent redemptions / approvals by locking membership rows in deterministic order.
    await tx.execute(sql`SELECT id FROM memberships ORDER BY customer_id FOR UPDATE`);

    // 3. Compute exact non-zero balances to offset.
    // For launch reset, only sum rows strictly before 2027-01-01T00:00:00+07:00 so post-launch points stay untouched.
    const balanceRows = await tx
      .select({
        customerId: pointsLedger.customerId,
        balance: sql<number>`coalesce(sum(${pointsLedger.points}), 0)::int`,
      })
      .from(pointsLedger)
      .where(isLaunchReset ? lt(pointsLedger.createdAt, cutoffAt) : undefined)
      .groupBy(pointsLedger.customerId)
      .having(sql`coalesce(sum(${pointsLedger.points}), 0) <> 0`);

    // 4. Insert append-only offset rows in chunks.
    const offsetEntries = balanceRows.map((r) => ({
      customerId: r.customerId,
      type: "adjust" as const,
      points: -Number(r.balance),
      reason: ledgerReason,
      branchId: null,
      createdById: opts.triggeredById ?? null,
      createdAt: now,
    }));

    for (let i = 0; i < offsetEntries.length; i += INSERT_CHUNK_SIZE) {
      await tx.insert(pointsLedger).values(offsetEntries.slice(i, i + INSERT_CHUNK_SIZE));
    }

    // 5. Auto-reject pending test-phase point adjustment requests.
    const rejectedRows = await tx
      .update(pointAdjustmentRequests)
      .set({
        status: "rejected",
        reviewedById: opts.triggeredById ?? null,
        reviewNote: POINTS_RESET_REQUEST_NOTE,
        reviewedAt: now,
      })
      .where(
        isLaunchReset
          ? and(eq(pointAdjustmentRequests.status, "pending"), lt(pointAdjustmentRequests.createdAt, cutoffAt))
          : eq(pointAdjustmentRequests.status, "pending"),
      )
      .returning({ id: pointAdjustmentRequests.id });

    // 6. Ensure default poster rewards still pointing at legacy 2026-12-31 are extended to 2027-12-31.
    const extendedRewards = await tx
      .update(rewards)
      .set({ validUntil: POINTS_CAMPAIGN_REWARDS_VALID_UNTIL })
      .where(
        and(
          inArray(rewards.code, [...DEFAULT_POSTER_REWARD_CODES]),
          eq(rewards.validUntil, LEGACY_REWARDS_VALID_UNTIL),
        ),
      )
      .returning({ id: rewards.id });

    const resetMembersCount = balanceRows.length;
    const totalPointsCleared = balanceRows.reduce((sum, r) => sum + Number(r.balance), 0);
    const rejectedRequestsCount = rejectedRows.length;

    const [updatedRecord] = await tx
      .update(pointsCampaignResets)
      .set({
        resetMembersCount,
        totalPointsCleared,
        rejectedRequestsCount,
      })
      .where(eq(pointsCampaignResets.campaignKey, campaignKey))
      .returning();

    await tx.insert(auditLogs).values({
      userId: opts.triggeredById ?? null,
      action: isLaunchReset ? "points.campaign.launch_reset" : "points.campaign.manual_reset",
      entity: "points_campaign",
      entityId: campaignKey,
      details: {
        triggerSource: opts.triggerSource,
        cutoffAt: cutoffAt.toISOString(),
        resetMembersCount,
        totalPointsCleared,
        rejectedRequestsCount,
        extendedRewardsCount: extendedRewards.length,
        note: noteTrimmed,
      },
    });

    return {
      executed: true as const,
      alreadyExecuted: false as const,
      skippedBeforeLaunch: false as const,
      isLaunchReset,
      record: updatedRecord,
      extendedRewardsCount: extendedRewards.length,
    };
  });
}

let launchResetConfirmed = false;

export function resetLaunchResetCache() {
  launchResetConfirmed = false;
}

/**
 * Guaranteed lazy auto-trigger:
 * - Before 1/1/2570 00:00 BKK: returns immediately with zero DB queries.
 * - On/after 1/1/2570 00:00 BKK: executes the one-time launch reset if it hasn't run yet,
 *   then caches confirmation in-process so subsequent requests pay zero overhead.
 */
export async function ensureLaunchPointsResetWithDb(
  database: DB,
  opts?: { now?: Date; skipCache?: boolean },
): Promise<ExecutePointsResetResult | null> {
  const now = opts?.now ?? new Date();
  if (isPointsTestPhase(now)) return null;
  if (!opts?.skipCache && launchResetConfirmed) return null;

  const [existing] = await database
    .select({ campaignKey: pointsCampaignResets.campaignKey })
    .from(pointsCampaignResets)
    .where(eq(pointsCampaignResets.campaignKey, POINTS_CAMPAIGN_KEY))
    .limit(1);

  if (existing) {
    if (!opts?.skipCache) launchResetConfirmed = true;
    return null;
  }

  const res = await executePointsResetWithDb(database, {
    mode: "launch",
    triggerSource: "auto",
    now,
  });
  if (!opts?.skipCache && (res.executed || res.alreadyExecuted)) {
    launchResetConfirmed = true;
  }
  return res;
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
    launchResetCompleted: Boolean(launchRecord),
    launchRecord: launchRecord
      ? { ...launchRecord.reset, triggeredByName: launchRecord.triggeredByName }
      : null,
    preview,
    history: historyRows.map((r) => ({ ...r.reset, triggeredByName: r.triggeredByName })),
  };
}
