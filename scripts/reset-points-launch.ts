// Run or preview the MANA CRM 1/1/2570 campaign launch points reset against DATABASE_URL or local PGlite.
// Usage:
//   npm run points:reset-launch -- --dry-run
//   npm run points:reset-launch            (executes launch reset on/after 1/1/2570 00:00 +07:00)
//   npm run points:reset-launch -- --force (executes manual reset immediately, even during test phase)
import { mkdirSync } from "node:fs";
import postgres from "postgres";
import { drizzle as drizzlePg } from "drizzle-orm/postgres-js";
import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import type { DB } from "../src/db";
import * as s from "../src/db/schema";
import { POINTS_CAMPAIGN_START_ISO, POINTS_CAMPAIGN_START_THAI_SHORT } from "../src/lib/points-campaign";
import { executePointsResetWithDb, getPointsCampaignStatusWithDb } from "../src/lib/points-reset-core";

async function runWithDb(db: DB) {
  const args = new Set(process.argv.slice(2));
  const dryRun = args.has("--dry-run");
  const force = args.has("--force");

  const status = await getPointsCampaignStatusWithDb(db);
  console.log("MANA CRM Points Campaign Status:", {
    launchAt: POINTS_CAMPAIGN_START_ISO,
    isTesting: status.isTesting,
    launchResetCompleted: status.launchResetCompleted,
    membersWithNonZeroPoints: status.preview.membersWithNonZeroPoints,
    totalPositivePoints: status.preview.totalPositivePoints,
    pendingAdjustmentRequests: status.preview.pendingAdjustmentRequests,
  });

  if (dryRun) {
    console.log("ℹ Dry-run mode — no changes written.");
    return;
  }

  const res = await executePointsResetWithDb(db, {
    mode: force ? "manual" : "launch",
    triggerSource: "script",
    note: force ? "CLI manual reset (--force)" : `CLI launch reset (${POINTS_CAMPAIGN_START_THAI_SHORT})`,
  });

  if (res.skippedBeforeLaunch) {
    console.log(
      `ℹ Launch time (${POINTS_CAMPAIGN_START_ISO}) has not arrived yet. Re-run on/after ${POINTS_CAMPAIGN_START_THAI_SHORT} or pass --force.`,
    );
    return;
  }

  if (res.alreadyExecuted) {
    console.log("✓ Launch points reset was already executed earlier:", res.record);
    return;
  }

  console.log("✓ Points reset complete:", {
    campaignKey: res.record.campaignKey,
    resetMembersCount: res.record.resetMembersCount,
    totalPointsCleared: res.record.totalPointsCleared,
    rejectedRequestsCount: res.record.rejectedRequestsCount,
    extendedRewardsCount: res.extendedRewardsCount,
  });
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (url) {
    console.log("Connecting to PostgreSQL (DATABASE_URL)...");
    const client = postgres(url, { max: 1 });
    try {
      const db = drizzlePg(client, { schema: s }) as unknown as DB;
      await runWithDb(db);
    } finally {
      await client.end();
    }
    return;
  }

  const dataDir = process.env.PGLITE_DIR ?? "./.data/pglite";
  console.log(`Connecting to local PGlite (${dataDir})...`);
  mkdirSync(dataDir, { recursive: true });
  const client = new PGlite(dataDir);
  try {
    const db = drizzlePglite(client, { schema: s });
    await runWithDb(db);
  } finally {
    await client.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
