import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { branches } from "@/db/schema";
import { verifyApiKey } from "@/lib/api-auth";
import { getDashboard, PERIODS, type PeriodKey } from "@/lib/dashboard";

export async function GET(request: Request) {
  if (!verifyApiKey(request.headers.get("x-api-key"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const url = new URL(request.url);
  const periodParam = url.searchParams.get("period") ?? "month";
  const period = (Object.keys(PERIODS).includes(periodParam) ? periodParam : "month") as PeriodKey;
  const branchParam = url.searchParams.get("branch")?.trim();

  let branchId: number | null = null;
  if (branchParam) {
    if (/^\d+$/.test(branchParam)) {
      branchId = Number(branchParam);
    } else {
      const [b] = await db.select({ id: branches.id }).from(branches).where(eq(branches.code, branchParam.toUpperCase()));
      if (!b) return NextResponse.json({ error: `Unknown branch: ${branchParam}` }, { status: 404 });
      branchId = b.id;
    }
  }

  const data = await getDashboard({ branchId, period });
  return NextResponse.json({
    ok: true,
    environment: "development",
    period,
    branchId,
    dashboard: data,
  });
}
