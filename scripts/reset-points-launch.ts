// Read-only status preview. Campaign-wide reset disabled; balances are retained.
// Usage:
//   npm run points:reset-launch -- --dry-run
// Any reset or --force invocation is rejected before connecting to a database.
import { mkdirSync } from "node:fs";
import postgres from "postgres";
import { drizzle as drizzlePg } from "drizzle-orm/postgres-js";
import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import type { DB } from "../src/db";
import * as s from "../src/db/schema";
import { POINTS_CAMPAIGN_START_ISO } from "../src/lib/points-campaign";
import { getPointsCampaignStatusWithDb } from "../src/lib/points-reset-core";

async function runWithDb(db: DB) {
  const status = await getPointsCampaignStatusWithDb(db);
  console.log("MANA CRM Points Campaign Status:", {
    launchAt: POINTS_CAMPAIGN_START_ISO,
    isTesting: status.isTesting,
    launchResetCompleted: status.launchResetCompleted,
    resetEnabled: status.resetEnabled,
    balancePolicy: status.balancePolicy,
    membersWithNonZeroPoints: status.preview.membersWithNonZeroPoints,
    totalPositivePoints: status.preview.totalPositivePoints,
    pendingAdjustmentRequests: status.preview.pendingAdjustmentRequests,
  });

  console.log("ℹ Read-only status — no changes written.");

}

async function main() {
  const args = new Set(process.argv.slice(2));
  if (!args.has("--dry-run") || args.has("--force")) {
    console.error("Campaign-wide points reset disabled. Use --dry-run to inspect read-only status.");
    process.exitCode = 1;
    return;
  }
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
