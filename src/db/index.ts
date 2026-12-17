// Dual-mode database connection:
// - Production / Cloud (DATABASE_URL set): PostgreSQL via postgres.js (works with Neon, Supabase, RDS, etc.)
// - Local Development (no DATABASE_URL): PGlite (PostgreSQL WASM in ./.data/pglite) with process lock.
import postgres from "postgres";
import { drizzle as drizzlePg } from "drizzle-orm/postgres-js";
import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite, type PgliteDatabase } from "drizzle-orm/pglite";
import * as schema from "./schema";
import { acquireLock } from "./local-lock";

export type DB = PgliteDatabase<typeof schema>;

const dataDir = process.env.PGLITE_DIR ?? "./.data/pglite";
const g = globalThis as unknown as { __manaDb?: DB };

/** Opens the database on first use only (so `next build` never touches it). */
function getDb(): DB {
  if (!g.__manaDb) {
    const url = process.env.DATABASE_URL;
    if (url) {
      const client = postgres(url, { prepare: false, max: 5, idle_timeout: 20 });
      g.__manaDb = drizzlePg(client, { schema }) as unknown as DB;
    } else {
      acquireLock(dataDir);
      g.__manaDb = drizzlePglite(new PGlite(dataDir), { schema });
    }
  }
  return g.__manaDb;
}

export const db = new Proxy({} as DB, {
  get(_target, prop) {
    const real = getDb();
    const value = Reflect.get(real, prop, real);
    return typeof value === "function" ? value.bind(real) : value;
  },
});

export { schema };
