// Run Drizzle migrations against DATABASE_URL (Neon / PostgreSQL) or local PGlite.
import postgres from "postgres";
import { drizzle as drizzlePg } from "drizzle-orm/postgres-js";
import { migrate as migratePg } from "drizzle-orm/postgres-js/migrator";
import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import { mkdirSync } from "node:fs";

async function main() {
  const url = process.env.DATABASE_URL;
  if (url) {
    console.log("Running migrations against PostgreSQL (DATABASE_URL)...");
    const sql = postgres(url, { max: 1 });
    const db = drizzlePg(sql);
    await migratePg(db, { migrationsFolder: "./drizzle" });
    await sql.end();
    console.log("✓ PostgreSQL migrations complete");
    return;
  }

  const dataDir = process.env.PGLITE_DIR ?? "./.data/pglite";
  console.log(`Running migrations against local PGlite (${dataDir})...`);
  mkdirSync(dataDir, { recursive: true });
  const client = new PGlite(dataDir);
  const db = drizzlePglite(client);
  await migratePglite(db, { migrationsFolder: "./drizzle" });
  await client.close();
  console.log("✓ Local PGlite migrations complete");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
