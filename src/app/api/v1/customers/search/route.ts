import { NextResponse } from "next/server";
import { verifyApiKey } from "@/lib/api-auth";
import { listCustomers } from "@/lib/customers";

export async function GET(request: Request) {
  if (!verifyApiKey(request.headers.get("x-api-key"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const url = new URL(request.url);
  const q = (url.searchParams.get("q") ?? url.searchParams.get("phone") ?? url.searchParams.get("code") ?? "").trim();
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") ?? 25) || 25));

  if (q.length < 2) {
    return NextResponse.json({ error: "Query parameter q/phone/code must be at least 2 characters" }, { status: 400 });
  }

  const rows = await listCustomers({ q, limit });
  return NextResponse.json({
    ok: true,
    count: rows.length,
    customers: rows.map((r) => ({
      id: r.id,
      code: r.code,
      firstName: r.firstName,
      lastName: r.lastName,
      nickname: r.nickname,
      phone: r.phone,
      tierCode: r.tierCode,
      tierName: r.tierName,
      segment: r.segment,
      points: r.points,
      visits: r.visits,
      totalBaht: r.totalSatang / 100,
      lastVisitAt: r.lastVisitAt,
    })),
  });
}
