import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { branches, customerConsents } from "@/db/schema";
import { ForbiddenError, requirePermission } from "@/lib/session";
import { listCustomers } from "@/lib/customers";
import { logAudit } from "@/lib/audit";
import { toCsv } from "@/lib/csv";
import { displayPhone } from "@/lib/format";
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
  const q = searchParams.get("q") ?? "";
  const segment = searchParams.get("segment") ?? "";
  const marketingOnly = searchParams.get("marketingOnly") === "1";

  const consentRows = await db
    .select({ customerId: customerConsents.customerId, granted: customerConsents.granted })
    .from(customerConsents)
    .where(eq(customerConsents.type, "marketing"))
    .orderBy(desc(customerConsents.createdAt), desc(customerConsents.id));
  const marketingMap = new Map<number, boolean>();
  for (const r of consentRows) if (!marketingMap.has(r.customerId)) marketingMap.set(r.customerId, r.granted);

  const allBranches = await db.select().from(branches);
  const bName = (id: number | null) => allBranches.find((b) => b.id === id)?.name ?? "";

  let rows = await listCustomers({ q: q || undefined, limit: 10000 });
  if (user.branchId) rows = rows.filter((c) => c.preferredBranchId === user.branchId);
  if (segment) rows = rows.filter((c) => c.segment === segment);
  if (marketingOnly) rows = rows.filter((c) => marketingMap.get(c.id) === true);

  const csv = toCsv(
    ["Code", "FirstName", "LastName", "Nickname", "Phone", "Tier", "Segment", "PreferredBranch", "Visits", "TotalSpendTHB", "Points", "MarketingConsent", "LastVisit"],
    rows.map((c) => [
      c.code,
      c.firstName,
      c.lastName ?? "",
      c.nickname ?? "",
      displayPhone(c.phone),
      c.tierName ?? "",
      c.segment,
      bName(c.preferredBranchId),
      c.visits,
      (c.totalSatang / 100).toFixed(2),
      c.points,
      marketingMap.get(c.id) ? "YES" : "NO",
      c.lastVisitAt ? c.lastVisitAt.toISOString().slice(0, 10) : "",
    ]),
  );

  await logAudit({
    userId: user.id,
    action: "export.customers",
    entity: "customer",
    branchId: user.branchId,
    details: { count: rows.length, segment: segment || null, marketingOnly, q: q || null },
  });

  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="mana-customers-${bangkokToday()}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
