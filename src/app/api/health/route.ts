import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { branches, customers, users } from "@/db/schema";

export const dynamic = "force-dynamic";

/** Health endpoint verifying live database connectivity without exposing credentials. */
export async function GET() {
  const engine = process.env.DATABASE_URL ? "postgresql" : "pglite";
  try {
    const [[b], [u], [c]] = await Promise.all([
      db.select({ count: sql<number>`count(*)::int` }).from(branches),
      db.select({ count: sql<number>`count(*)::int` }).from(users),
      db.select({ count: sql<number>`count(*)::int` }).from(customers),
    ]);
    return NextResponse.json({
      ok: true,
      engine,
      database: "connected",
      counts: {
        branches: b?.count ?? 0,
        users: u?.count ?? 0,
        customers: c?.count ?? 0,
      },
      checkedAt: new Date().toISOString(),
    });
  } catch (error) {
    console.error("Health check database error:", error);
    return NextResponse.json(
      {
        ok: false,
        engine,
        database: "error",
        checkedAt: new Date().toISOString(),
      },
      { status: 503 },
    );
  }
}
