// Run Drizzle migrations and idempotently bootstrap required reference data
// (branches, membership tiers, poster rewards, automation rules, and optional initial Owner)
// WITHOUT inserting synthetic demo customers or transactions.
// Safe for a clean real PostgreSQL database (DATABASE_URL) or local PGlite.
import { mkdirSync } from "node:fs";
import bcrypt from "bcryptjs";
import { sql } from "drizzle-orm";
import postgres from "postgres";
import { drizzle as drizzlePg } from "drizzle-orm/postgres-js";
import { migrate as migratePg } from "drizzle-orm/postgres-js/migrator";
import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import * as s from "../src/db/schema";
import { MANA_REWARDS, MANA_TIERS } from "../src/lib/membership";
import { DEFAULT_AUTOMATION_RULES } from "../src/lib/spec-modules";

type AnyDb = ReturnType<typeof drizzlePglite<typeof s>>;

const DEFAULT_BRANCHES = [
  { code: "GARDEN", name: "MANA Garden", concept: "Family & Lifestyle" },
  { code: "RATCHAYOTHIN", name: "MANA Ratchayothin", concept: "Dining & Social" },
] as const;

async function bootstrapReferenceData(db: AnyDb) {
  await db.insert(s.branches).values([...DEFAULT_BRANCHES]).onConflictDoNothing({ target: s.branches.code });
  await db.insert(s.membershipTiers).values(MANA_TIERS).onConflictDoNothing({ target: s.membershipTiers.code });
  await db.insert(s.rewards).values(MANA_REWARDS).onConflictDoNothing({ target: s.rewards.code });
  await db
    .insert(s.automationRules)
    .values(DEFAULT_AUTOMATION_RULES.map((r) => ({ ...r, enabled: false })))
    .onConflictDoNothing({ target: s.automationRules.key });

  const [{ userCount }] = await db.select({ userCount: sql<number>`count(*)::int` }).from(s.users);
  if (userCount === 0) {
    const email = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase();
    const password = process.env.BOOTSTRAP_ADMIN_PASSWORD;
    const name = process.env.BOOTSTRAP_ADMIN_NAME?.trim() || "MANA Owner";
    if (email && password && password.length >= 8) {
      const hash = await bcrypt.hash(password, 10);
      await db.insert(s.users).values({ email, name, role: "owner", passwordHash: hash });
      console.log(`✓ Created initial Owner account: ${email}`);
    } else {
      console.log(
        "ℹ No users exist yet. Re-run with BOOTSTRAP_ADMIN_EMAIL and BOOTSTRAP_ADMIN_PASSWORD (>= 8 chars) to create the initial Owner.",
      );
    }
  }

  const [[b], [t], [r], [a], [u]] = await Promise.all([
    db.select({ n: sql<number>`count(*)::int` }).from(s.branches),
    db.select({ n: sql<number>`count(*)::int` }).from(s.membershipTiers),
    db.select({ n: sql<number>`count(*)::int` }).from(s.rewards),
    db.select({ n: sql<number>`count(*)::int` }).from(s.automationRules),
    db.select({ n: sql<number>`count(*)::int` }).from(s.users),
  ]);
  console.log("✓ Reference data ready:", { branches: b.n, tiers: t.n, rewards: r.n, automationRules: a.n, users: u.n });
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (url) {
    console.log("Bootstrapping PostgreSQL (DATABASE_URL)...");
    const client = postgres(url, { max: 1 });
    try {
      const db = drizzlePg(client, { schema: s });
      await migratePg(db, { migrationsFolder: "./drizzle" });
      await bootstrapReferenceData(db as unknown as AnyDb);
    } finally {
      await client.end();
    }
    return;
  }

  const dataDir = process.env.PGLITE_DIR ?? "./.data/pglite";
  console.log(`Bootstrapping local PGlite (${dataDir})...`);
  mkdirSync(dataDir, { recursive: true });
  const client = new PGlite(dataDir);
  try {
    const db = drizzlePglite(client, { schema: s });
    await migratePglite(db, { migrationsFolder: "./drizzle" });
    await bootstrapReferenceData(db);
  } finally {
    await client.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
