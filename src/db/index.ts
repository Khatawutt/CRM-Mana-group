// Development database: PGlite (real PostgreSQL compiled to WASM, stored in ./.data).
// No cloud resources. To move to Neon later, swap getDb() for drizzle-orm/neon-http
// with DATABASE_URL — the schema and queries stay the same.
import { PGlite } from "@electric-sql/pglite";
import { drizzle, type PgliteDatabase } from "drizzle-orm/pglite";
import * as schema from "./schema";
import { acquireLock } from "./local-lock";

export type DB = PgliteDatabase<typeof schema>;

const dataDir = process.env.PGLITE_DIR ?? "./.data/pglite";
const g = globalThis as unknown as { __manaDb?: DB };

/** Opens the database on first use only (so `next build` never touches it) and locks it to this process. */
function getDb(): DB {
  if (!g.__manaDb) {
    acquireLock(dataDir);
    g.__manaDb = drizzle(new PGlite(dataDir), { schema });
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
