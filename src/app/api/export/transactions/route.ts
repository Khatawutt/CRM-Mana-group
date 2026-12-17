import { NextResponse } from "next/server";
import { and, desc, eq, gte, lt } from "drizzle-orm";
import { db } from "@/db";
import { branches, customers, transactions } from "@/db/schema";
import { ForbiddenError, requirePermission } from "@/lib/session";
import { can } from "@/lib/permissions";
import { periodRange, PERIODS, type PeriodKey } from "@/lib/dashboard";
import { logAudit } from "@/lib/audit";
import { toCsv } from "@/lib/csv";
import { bangkokToday } from "@/lib/membership";

export async function GET(request: Request) {
  let user;
  try {
    user = await requirePermission("export.data");
  } catch (e) {
    const status = e instanceof ForbiddenError ? 403 : 401;
    return NextResponse.json({ error: (e as Error).message }, { status });
  }

  const { searchParams } = new URL(request.url);
  const periodParam = searchParams.get("period") ?? "month";
  const period = (Object.keys(PERIODS).includes(periodParam) ? periodParam : "month") as PeriodKey;
  const requestedBranch = Number(searchParams.get("branch")) || null;
  const branchId = can(user.role, "dashboard.all") ? requestedBranch : user.branchId;
  const { start, end } = periodRange(period);

  const allBranches = await db.select().from(branches);
  const bName = (id: number) => allBranches.find((b) => b.id === id)?.name ?? "";

  const rows = await db
    .select({
      occurredAt: transactions.occurredAt,
      branchId: transactions.branchId,
      billNo: transactions.billNo,
      source: transactions.source,
      netAmountSatang: transactions.netAmountSatang,
      guests: transactions.guests,
      note: transactions.note,
      customerCode: customers.code,
      firstName: customers.firstName,
      lastName: customers.lastName,
    })
    .from(transactions)
    .leftJoin(customers, eq(customers.id, transactions.customerId))
    .where(and(gte(transactions.occurredAt, start), lt(transactions.occurredAt, end), branchId ? eq(transactions.branchId, branchId) : undefined))
    .orderBy(desc(transactions.occurredAt))
    .limit(20000);

  const csv = toCsv(
    ["OccurredAt", "Branch", "BillNo", "Source", "MemberCode", "MemberName", "Guests", "NetAmountTHB", "Note"],
    rows.map((r) => [
      r.occurredAt.toISOString(),
      bName(r.branchId),
      r.billNo,
      r.source,
      r.customerCode ?? "WALK-IN",
      r.firstName ? [r.firstName, r.lastName].filter(Boolean).join(" ") : "",
      r.guests ?? "",
      (r.netAmountSatang / 100).toFixed(2),
      r.note ?? "",
    ]),
  );

  await logAudit({
    userId: user.id,
    action: "export.transactions",
    entity: "transaction",
    branchId,
    details: { count: rows.length, period },
  });

  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="mana-transactions-${period}-${bangkokToday()}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
