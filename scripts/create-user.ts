// Create a staff account (any role) against DATABASE_URL (Neon / PostgreSQL) or local PGlite.
// Usage: npm run user:create -- --name "Full Name" --email user@example.com --password xxxxxxxx --role bom
// Roles: owner / bom / supervisor / staff. Supervisor & staff also need --branch GARDEN|RATCHAYOTHIN.
import { parseArgs } from "node:util";
import { mkdirSync } from "node:fs";
import bcrypt from "bcryptjs";
import postgres from "postgres";
import { drizzle as drizzlePg } from "drizzle-orm/postgres-js";
import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import * as s from "../src/db/schema";
import { ROLES } from "../src/db/schema";
import { acquireLock } from "../src/db/local-lock";

type AnyDb = ReturnType<typeof drizzlePglite<typeof s>>;

async function main() {
  const { values } = parseArgs({
    options: {
      name: { type: "string" },
      email: { type: "string" },
      password: { type: "string" },
      role: { type: "string", default: "bom" },
      branch: { type: "string" },
    },
  });

  const name = values.name?.trim() ?? "";
  const email = values.email?.trim().toLowerCase() ?? "";
  const password = values.password ?? "";
  const role = values.role?.trim().toLowerCase() ?? "";
  const branchCode = values.branch?.trim().toUpperCase();

  if (name.length < 2) {
    console.error("✗ กรุณาระบุชื่อ-นามสกุล: --name \"Full Name\"");
    process.exit(1);
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    console.error("✗ อีเมลไม่ถูกต้อง: --email user@example.com");
    process.exit(1);
  }
  if (password.length < 8) {
    console.error("✗ รหัสผ่านต้องมีอย่างน้อย 8 ตัวอักษร");
    process.exit(1);
  }
  if (!(ROLES as readonly string[]).includes(role)) {
    console.error(`✗ role ต้องเป็นหนึ่งใน: ${ROLES.join(" / ")}`);
    process.exit(1);
  }
  const needsBranch = role === "supervisor" || role === "staff";
  if (needsBranch && !branchCode) {
    console.error("✗ Supervisor และ Staff ต้องระบุสาขา: --branch GARDEN หรือ RATCHAYOTHIN");
    process.exit(1);
  }

  let branchId: number | null = null;
  const db = await openDb();
  if (branchCode) {
    const [branch] = await db.select().from(s.branches).where(eq(s.branches.code, branchCode));
    if (!branch) {
      console.error(`✗ ไม่พบสาขารหัส ${branchCode}`);
      process.exit(1);
    }
    branchId = branch.id;
  }

  const passwordHash = await bcrypt.hash(password, 10);
  try {
    await db.insert(s.users).values({ email, name, role: role as (typeof ROLES)[number], passwordHash, branchId, active: true });
    console.log(`✓ สร้างบัญชี ${role}: ${email}`);
  } catch (e) {
    const err = e as { code?: string; cause?: { code?: string } };
    if (err?.code === "23505" || err?.cause?.code === "23505") {
      console.error(`✗ อีเมลนี้ถูกใช้งานแล้ว: ${email}`);
      process.exit(1);
    }
    throw e;
  }
  await closeDb();
}

let pgClient: ReturnType<typeof postgres> | null = null;
let pgliteClient: PGlite | null = null;

async function openDb(): Promise<AnyDb> {
  const url = process.env.DATABASE_URL;
  if (url) {
    console.log("Connecting to PostgreSQL (DATABASE_URL)...");
    pgClient = postgres(url, { max: 1 });
    return drizzlePg(pgClient, { schema: s }) as unknown as AnyDb;
  }
  const dataDir = process.env.PGLITE_DIR ?? "./.data/pglite";
  console.log(`Connecting to local PGlite (${dataDir})...`);
  mkdirSync(dataDir, { recursive: true });
  acquireLock(dataDir);
  pgliteClient = new PGlite(dataDir);
  return drizzlePglite(pgliteClient, { schema: s }) as unknown as AnyDb;
}

async function closeDb() {
  await pgClient?.end();
  await pgliteClient?.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
