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
  POINTS_CAMPAIGN_RESET_ENABLED,
  POINTS_CAMPAIGN_BALANCE_POLICY,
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
    expect(getPointsCampaignNotice(oneMsBefore)?.staffBody).toContain("ไม่ล้างแต้ม");
    expect(getPointsCampaignNotice(oneMsBefore)?.memberBody).toContain("ไม่ถูกรีเซ็ต");
    expect(getPointsCampaignNotice(exactLaunch)).toBeNull();
  });

  it("computes remaining Bangkok calendar days accurately", () => {
    expect(daysUntilCampaignLaunch(new Date("2026-12-23T12:30:00+07:00"))).toBe(9);
    expect(daysUntilCampaignLaunch(new Date("2026-12-31T23:59:00+07:00"))).toBe(1);
    expect(daysUntilCampaignLaunch(new Date("2027-01-01T00:00:00+07:00"))).toBe(0);
  });
});

describe("points campaign balance retention (PostgreSQL integration)", () => {
  it("makes the automatic hook and manual reset engine query-free, both before and after 1/1/2570", async () => {
    const impossibleDb = new Proxy({}, {
      get() { throw new Error("disabled reset must never touch database"); },
    }) as DB;
    expect(POINTS_CAMPAIGN_RESET_ENABLED).toBe(false);
    for (const now of [
      new Date("2026-12-31T23:59:59.999+07:00"),
      new Date("2027-01-01T00:00:00+07:00"),
      new Date("2027-01-02T12:00:00+07:00"),
    ]) {
      resetLaunchResetCache();
      expect(await ensureLaunchPointsResetWithDb(impossibleDb, { now, skipCache: true })).toBeNull();
      for (const mode of ["manual", "launch"] as const) {
        for (const triggerSource of ["auto", "manual", "api", "script"] as const) {
          const result = await executePointsResetWithDb(impossibleDb, { mode, triggerSource, now });
          expect(result).toMatchObject({
            executed: false, skippedDisabled: true, record: null, extendedRewardsCount: 0,
          });
        }
      }
    }
  });

  it("retains all balances, ledger history, tiers, pending adjustments and rewards across launch, including forced API/CLI/manual calls", async () => {
    const env = await createMigratedTestDb();
    try {
      resetLaunchResetCache();
      const dec25 = new Date("2026-12-25T12:00:00+07:00");
      const dec26 = new Date("2026-12-26T15:00:00+07:00");
      const jan1Morning = new Date("2027-01-01T00:05:00+07:00");
      const jan1Run = new Date("2027-01-01T00:06:00+07:00");

      await env.db.insert(schema.pointsLedger).values([
        { customerId: env.customers.c1.id, type: "earn", points: 120, reason: "test-1", createdAt: dec25 },
        { customerId: env.customers.c1.id, type: "redeem", points: -20, reason: "test-redeem", createdAt: dec26 },
        { customerId: env.customers.c2.id, type: "earn", points: 50, reason: "test-2", createdAt: dec25 },
        { customerId: env.customers.c2.id, type: "redeem", points: -50, reason: "test-2-redeem", createdAt: dec26 },
        { customerId: env.customers.c3.id, type: "earn", points: 80, reason: "test-3", createdAt: dec25 },
        { customerId: env.customers.c3.id, type: "earn", points: 30, reason: "real-campaign-bill", createdAt: jan1Morning },
      ]);
      await env.db.insert(schema.pointAdjustmentRequests).values([
        { customerId: env.customers.c1.id, points: 40, reason: "before launch", requestedById: env.bom.id, createdAt: dec26 },
        { customerId: env.customers.c3.id, points: 15, reason: "after launch", requestedById: env.bom.id, createdAt: jan1Morning },
      ]);

      const originalLedger = await env.db.select().from(schema.pointsLedger);
      const originalRequests = await env.db.select().from(schema.pointAdjustmentRequests);
      const originalTiers = await env.db.select().from(schema.memberships);
      const originalRewards = await env.db.select().from(schema.rewards);
      const originalAudits = await env.db.select().from(schema.auditLogs);

      for (const now of [dec26, new Date("2027-01-01T00:00:00+07:00"), jan1Run]) {
        expect(await ensureLaunchPointsResetWithDb(env.db, { now })).toBeNull();
        for (const triggerSource of ["manual", "api", "script"] as const) {
          for (const mode of ["manual", "launch"] as const) {
            expect((await executePointsResetWithDb(env.db, {
              mode, triggerSource, now, triggeredById: env.bom.id,
            })).skippedDisabled).toBe(true);
          }
        }
      }

      expect(await getBalance(env.db, env.customers.c1.id)).toBe(100);
      expect(await getBalance(env.db, env.customers.c2.id)).toBe(0);
      expect(await getBalance(env.db, env.customers.c3.id)).toBe(110);
      expect(await env.db.select().from(schema.pointsLedger)).toEqual(originalLedger);
      expect(await env.db.select().from(schema.pointAdjustmentRequests)).toEqual(originalRequests);
      expect(await env.db.select().from(schema.memberships)).toEqual(originalTiers);
      expect(await env.db.select().from(schema.rewards)).toEqual(originalRewards);
      expect(await env.db.select().from(schema.auditLogs)).toEqual(originalAudits);
      expect(await env.db.select().from(schema.pointsCampaignResets)).toHaveLength(0);

      const status = await getPointsCampaignStatusWithDb(env.db, jan1Run);
      expect(status.isTesting).toBe(false);
      expect(status.resetEnabled).toBe(false);
      expect(status.balancePolicy).toBe(POINTS_CAMPAIGN_BALANCE_POLICY);
      expect(status.launchResetCompleted).toBe(false);
      expect(status.preview.totalPositivePoints).toBe(210);
      expect(status.preview.pendingAdjustmentRequests).toBe(2);

      // Normal accrual after official launch remains additive to the retained balance.
      await env.db.insert(schema.pointsLedger).values({
        customerId: env.customers.c1.id, type: "earn", points: 50, reason: "post-launch accrual",
        createdAt: new Date("2027-01-02T12:00:00+07:00"),
      });
      await ensureLaunchPointsResetWithDb(env.db, { now: new Date("2027-01-02T12:01:00+07:00") });
      expect(await getBalance(env.db, env.customers.c1.id)).toBe(150);
    } finally {
      await env.client.close();
    }
  });
});
