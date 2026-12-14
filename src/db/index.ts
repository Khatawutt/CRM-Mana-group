// Development database: PGlite (real PostgreSQL compiled to WASM, stored in ./.data).
// No cloud resources. To move to Neon later, swap this file for drizzle-orm/neon-http
// with DATABASE_URL — the schema and queries stay the same.
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "./schema";

const dataDir = process.env.PGLITE_DIR ?? "./.data/pglite";

const g = globalThis as unknown as { __manaPg?: PGlite };
const client = g.__manaPg ?? new PGlite(dataDir);
if (process.env.NODE_ENV !== "production") g.__manaPg = client;

export const db = drizzle(client, { schema });
export { schema };
export type DB = typeof db;
