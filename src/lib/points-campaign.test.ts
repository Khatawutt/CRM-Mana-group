import { describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq, sql } from "drizzle-orm";
import * as schema from "../db/schema";
import type { DB } from "../db";
import { MANA_REWARDS, MANA_TIERS } from "./membership";
import {
  POINTS_CAMPAIGN_KEY,
  POINTS_CAMPAIGN_REWARDS_VALID_UNTIL,
  POINTS_CAMPAIGN_START_DATE,
  daysUntilCampaignLaunch,
  getPointsCampaignNotice,
  isPointsTestPhase,
} from "./points-campaign";
import {
  ensureLaunchPointsResetWithDb,
  executePointsResetWithDb,
  getPointsCampaignStatusWithDb,
  resetLaunchResetCache,
} from "./points-reset-core";

async function createMigratedTestDb() {
  const client = new PGlite();
  const db = drizzle(client, { schema }) as unknown as DB;
  await migrate(db as Parameters<typeof migrate>[0], { migrationsFolder: "./drizzle" });

  const [branch] = await db
    .insert(schema.branches)
    .values({ code: "GARDEN", name: "MANA Garden" })
    .returning();
  const tiers = await db.insert(schema.membershipTiers).values(MANA_TIERS).returning();
  await db
    .insert(schema.rewards)
    .values(MANA_REWARDS.map((r) => ({ ...r, validUntil: "2026-12-31" })));
  const [bom] = await db
    .insert(schema.users)
    .values({
      email: "bom@test.local",
      name: "Test BOM",
      passwordHash: "hash",
      role: "bom",
    })
    .returning();

  const [c1, c2, c3] = await db
    .insert(schema.customers)
    .values([
      { code: "MANA-000001", firstName: "Alice", phone: "0811111111", registeredBranchId: branch.id },
      { code: "MANA-000002", firstName: "Bob", phone: "0822222222", registeredBranchId: branch.id },
      { code: "MANA-000003", firstName: "Carol", phone: "0833333333", registeredBranchId: branch.id },
    ])
    .returning();

  const olive = tiers.find((t) => t.code === "OLIVE")!;
  const sage = tiers.find((t) => t.code === "SAGE")!;
  const lav = tiers.find((t) => t.code === "LAVENDER")!;

  await db.insert(schema.memberships).values([
    { customerId: c1.id, tierId: olive.id },
    { customerId: c2.id, tierId: lav.id },
    { customerId: c3.id, tierId: sage.id },
  ]);

  return { client, db, branch, bom, customers: { c1, c2, c3 }, tiers: { lav, olive, sage } };
}

async function getBalance(db: DB, customerId: number) {
  const [{ bal }] = await db
    .select({ bal: sql<number>`coalesce(sum(${schema.pointsLedger.points}), 0)::int` })
    .from(schema.pointsLedger)
    .where(eq(schema.pointsLedger.customerId, customerId));
  return Number(bal);
}

describe("points campaign phase rules (1/1/2570)", () => {
  it("switches from testing to live at exact 1/1/2570 00:00:00 +07:00", () => {
    const oneMsBefore = new Date("2026-12-31T16:59:59.999Z"); // 2026-12-31 23:59:59.999 BKK
    const exactLaunch = new Date("2026-12-31T17:00:00.000Z"); // 2027-01-01 00:00:00.000 BKK

    expect(POINTS_CAMPAIGN_START_DATE.toISOString()).toBe("2026-12-31T17:00:00.000Z");
    expect(isPointsTestPhase(oneMsBefore)).toBe(true);
    expect(isPointsTestPhase(exactLaunch)).toBe(false);

    expect(getPointsCampaignNotice(oneMsBefore)).not.toBeNull();
    expect(getPointsCampaignNotice(oneMsBefore)?.launchDateShort).toBe("1/1/2570");
    expect(getPointsCampaignNotice(exactLaunch)).toBeNull();
  });

  it("computes remaining Bangkok calendar days accurately", () => {
    expect(daysUntilCampaignLaunch(new Date("2026-12-23T12:30:00+07:00"))).toBe(9);
    expect(daysUntilCampaignLaunch(new Date("2026-12-31T23:59:00+07:00"))).toBe(1);
    expect(daysUntilCampaignLaunch(new Date("2027-01-01T00:00:00+07:00"))).toBe(0);
  });
});

describe("points campaign reset engine (PostgreSQL integration)", () => {
  it("does not run launch reset before 1/1/2570", async () => {
    const env = await createMigratedTestDb();
    try {
      resetLaunchResetCache();
      await env.db.insert(schema.pointsLedger).values({
        customerId: env.customers.c1.id,
        type: "earn",
        points: 120,
        reason: "ทดสอบบิล 1",
        createdAt: new Date("2026-12-23T10:00:00+07:00"),
      });

      const beforeLaunch = new Date("2026-12-31T23:59:59+07:00");
      expect(await ensureLaunchPointsResetWithDb(env.db, { now: beforeLaunch, skipCache: true })).toBeNull();

      const explicit = await executePointsResetWithDb(env.db, {
        mode: "launch",
        triggerSource: "api",
        now: beforeLaunch,
      });
      expect(explicit.executed).toBe(false);
      expect(explicit.skippedBeforeLaunch).toBe(true);
      expect(await getBalance(env.db, env.customers.c1.id)).toBe(120);
    } finally {
      await env.client.close();
    }
  });

  it("resets only pre-launch points to 0 on 1/1/2570, preserves post-launch points, tiers, and audit history, and is idempotent", async () => {
    const env = await createMigratedTestDb();
    try {
      resetLaunchResetCache();
      const dec25 = new Date("2026-12-25T12:00:00+07:00");
      const dec26 = new Date("2026-12-26T15:00:00+07:00");
      const jan1Morning = new Date("2027-01-01T00:05:00+07:00");
      const jan1ResetRun = new Date("2027-01-01T00:06:00+07:00");

      // c1: +120 earn, -20 redeem => net 100 test points
      // c2: +50 earn, -50 redeem => net 0 test points (should NOT get an offset row)
      // c3: +80 test points BEFORE launch + 30 real points ON 1/1/2570 (should end up with 30!)
      await env.db.insert(schema.pointsLedger).values([
        { customerId: env.customers.c1.id, type: "earn", points: 120, reason: "test-1", createdAt: dec25 },
        { customerId: env.customers.c1.id, type: "redeem", points: -20, reason: "test-redeem", createdAt: dec26 },
        { customerId: env.customers.c2.id, type: "earn", points: 50, reason: "test-2", createdAt: dec25 },
        { customerId: env.customers.c2.id, type: "redeem", points: -50, reason: "test-2-redeem", createdAt: dec26 },
        { customerId: env.customers.c3.id, type: "earn", points: 80, reason: "test-3", createdAt: dec25 },
        { customerId: env.customers.c3.id, type: "earn", points: 30, reason: "real-campaign-bill", createdAt: jan1Morning },
      ]);

      // One pending adjustment request from test phase, one from post-launch
      const [preReq, postReq] = await env.db
        .insert(schema.pointAdjustmentRequests)
        .values([
          {
            customerId: env.customers.c1.id,
            points: 40,
            reason: "ขอปรับแต้มช่วงทดสอบ",
            requestedById: env.bom.id,
            createdAt: dec26,
          },
          {
            customerId: env.customers.c3.id,
            points: 15,
            reason: "ขอปรับแต้มแคมเปญจริง",
            requestedById: env.bom.id,
            createdAt: jan1Morning,
          },
        ])
        .returning();

      const res = await ensureLaunchPointsResetWithDb(env.db, { now: jan1ResetRun, skipCache: true });
      expect(res?.executed).toBe(true);
      if (res?.executed) {
        expect(res.record.campaignKey).toBe(POINTS_CAMPAIGN_KEY);
        expect(res.record.resetMembersCount).toBe(2); // c1 and c3 only (c2 already 0)
        expect(res.record.totalPointsCleared).toBe(180); // 100 + 80
        expect(res.record.rejectedRequestsCount).toBe(1);
        expect(res.extendedRewardsCount).toBe(5);
      }

      // Balances: c1=0, c2=0, c3=30 (real post-launch points preserved!)
      expect(await getBalance(env.db, env.customers.c1.id)).toBe(0);
      expect(await getBalance(env.db, env.customers.c2.id)).toBe(0);
      expect(await getBalance(env.db, env.customers.c3.id)).toBe(30);

      // Append-only history preserved for c1 (2 original + 1 adjust offset = 3 rows), c2 untouched (2 rows)
      const c1Ledger = await env.db
        .select()
        .from(schema.pointsLedger)
        .where(eq(schema.pointsLedger.customerId, env.customers.c1.id));
      expect(c1Ledger).toHaveLength(3);
      expect(c1Ledger.some((l) => l.type === "adjust" && l.points === -100)).toBe(true);

      const c2Ledger = await env.db
        .select()
        .from(schema.pointsLedger)
        .where(eq(schema.pointsLedger.customerId, env.customers.c2.id));
      expect(c2Ledger).toHaveLength(2);

      // Membership tiers preserved intact
      const [m1] = await env.db
        .select()
        .from(schema.memberships)
        .where(eq(schema.memberships.customerId, env.customers.c1.id));
      const [m3] = await env.db
        .select()
        .from(schema.memberships)
        .where(eq(schema.memberships.customerId, env.customers.c3.id));
      expect(m1.tierId).toBe(env.tiers.olive.id);
      expect(m3.tierId).toBe(env.tiers.sage.id);

      // Pre-launch pending request rejected; post-launch pending request remains pending
      const [preAfter] = await env.db
        .select()
        .from(schema.pointAdjustmentRequests)
        .where(eq(schema.pointAdjustmentRequests.id, preReq.id));
      const [postAfter] = await env.db
        .select()
        .from(schema.pointAdjustmentRequests)
        .where(eq(schema.pointAdjustmentRequests.id, postReq.id));
      expect(preAfter.status).toBe("rejected");
      expect(postAfter.status).toBe("pending");

      // Legacy 2026-12-31 rewards extended to 2027-12-31
      const allRewards = await env.db.select().from(schema.rewards);
      expect(allRewards.every((r) => r.validUntil === POINTS_CAMPAIGN_REWARDS_VALID_UNTIL)).toBe(true);

      // Audit log recorded
      const audits = await env.db
        .select()
        .from(schema.auditLogs)
        .where(eq(schema.auditLogs.action, "points.campaign.launch_reset"));
      expect(audits).toHaveLength(1);

      // Idempotency: calling launch reset a second time does not double-subtract
      const second = await executePointsResetWithDb(env.db, {
        mode: "launch",
        triggerSource: "api",
        now: new Date("2027-01-01T01:00:00+07:00"),
      });
      expect(second.executed).toBe(false);
      expect(second.alreadyExecuted).toBe(true);
      expect(await getBalance(env.db, env.customers.c1.id)).toBe(0);
      expect(await getBalance(env.db, env.customers.c3.id)).toBe(30);
    } finally {
      await env.client.close();
    }
  });

  it("allows BOM manual reset during testing while keeping the 1/1/2570 auto launch reset armed", async () => {
    const env = await createMigratedTestDb();
    try {
      resetLaunchResetCache();
      await env.db.insert(schema.pointsLedger).values({
        customerId: env.customers.c1.id,
        type: "earn",
        points: 200,
        reason: "early-test",
        createdAt: new Date("2026-12-24T10:00:00+07:00"),
      });

      // BOM manually resets on Dec 25
      const manualRes = await executePointsResetWithDb(env.db, {
        mode: "manual",
        triggerSource: "manual",
        triggeredById: env.bom.id,
        note: "ล้างแต้มรอบซ้อม",
        now: new Date("2026-12-25T10:00:00+07:00"),
      });
      expect(manualRes.executed).toBe(true);
      expect(manualRes.isLaunchReset).toBe(false);
      expect(await getBalance(env.db, env.customers.c1.id)).toBe(0);

      // More testing happens on Dec 28
      await env.db.insert(schema.pointsLedger).values({
        customerId: env.customers.c1.id,
        type: "earn",
        points: 65,
        reason: "second-test",
        createdAt: new Date("2026-12-28T14:00:00+07:00"),
      });
      expect(await getBalance(env.db, env.customers.c1.id)).toBe(65);

      // On 1/1/2570, the official launch reset still runs automatically and clears the remaining 65 test points!
      const launchRes = await ensureLaunchPointsResetWithDb(env.db, {
        now: new Date("2027-01-01T00:00:01+07:00"),
        skipCache: true,
      });
      expect(launchRes?.executed).toBe(true);
      if (launchRes?.executed) {
        expect(launchRes.record.campaignKey).toBe(POINTS_CAMPAIGN_KEY);
        expect(launchRes.record.totalPointsCleared).toBe(65);
      }
      expect(await getBalance(env.db, env.customers.c1.id)).toBe(0);

      const status = await getPointsCampaignStatusWithDb(env.db, new Date("2027-01-01T00:05:00+07:00"));
      expect(status.launchResetCompleted).toBe(true);
      expect(status.history).toHaveLength(2);

      // Post-launch safety: once launch reset has executed, real customer points earned on/after 1/1/2570
      // MUST NEVER be wiped by a subsequent manual reset call.
      await env.db.insert(schema.pointsLedger).values({
        customerId: env.customers.c1.id,
        type: "earn",
        points: 150,
        reason: "post-launch-real-bill",
        createdAt: new Date("2027-01-02T12:00:00+07:00"),
      });
      const postLaunchManual = await executePointsResetWithDb(env.db, {
        mode: "manual",
        triggerSource: "manual",
        triggeredById: env.bom.id,
        note: "accidental-click-after-launch",
        now: new Date("2027-01-02T13:00:00+07:00"),
      });
      expect(postLaunchManual.executed).toBe(false);
      expect(postLaunchManual.alreadyExecuted).toBe(true);
      expect(await getBalance(env.db, env.customers.c1.id)).toBe(150);
    } finally {
      await env.client.close();
    }
  });
});
