import { NextResponse } from "next/server";
import { and, eq, gte, sql } from "drizzle-orm";
import { db } from "@/db";
import { branches, customers, memberships, membershipTiers, pointsLedger, transactions } from "@/db/schema";
import { verifyApiKey } from "@/lib/api-auth";
import { parsePosTransaction } from "@/lib/pos";
import { pickTier, pointsForBill, TIER_WINDOW_DAYS } from "@/lib/membership";
import { toSatang } from "@/lib/format";
import { logAudit } from "@/lib/audit";
import { logIntegrationEvent } from "@/lib/integration-events";
import { ensureLaunchPointsReset } from "@/lib/points-reset";

export async function POST(request: Request) {
  if (!verifyApiKey(request.headers.get("x-api-key"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = parsePosTransaction(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid payload" }, { status: 400 });
  }
  const v = parsed.data;

  const [branch] = await db.select().from(branches).where(eq(branches.code, v.branchCode));
  if (!branch) {
    return NextResponse.json({ error: `Unknown branchCode: ${v.branchCode}` }, { status: 404 });
  }

  let customerId: number | null = null;
  if (v.memberCode) {
    const [c] = await db.select({ id: customers.id }).from(customers).where(eq(customers.code, v.memberCode));
    customerId = c?.id ?? null;
  } else if (v.phone && v.phone.length >= 9) {
    const [c] = await db.select({ id: customers.id }).from(customers).where(eq(customers.phone, v.phone));
    customerId = c?.id ?? null;
  }

  const net = toSatang(v.netAmountBaht);
  const occurredAt = v.occurredAt ? new Date(v.occurredAt) : new Date();

  await ensureLaunchPointsReset();
  try {
    const result = await db.transaction(async (tx) => {
      const [existing] = await tx
        .select({ id: transactions.id })
        .from(transactions)
        .where(and(eq(transactions.branchId, branch.id), eq(transactions.billNo, v.billNo)));
      if (existing) return { duplicate: true as const, transactionId: existing.id, points: 0, upgradedTo: null };

      const [t] = await tx
        .insert(transactions)
        .values({
          customerId,
          branchId: branch.id,
          billNo: v.billNo,
          source: "pos",
          netAmountSatang: net,
          guests: v.guests ?? null,
          occurredAt,
          note: v.note ?? null,
        })
        .returning({ id: transactions.id });

      if (!customerId) {
        return { duplicate: false as const, transactionId: t.id, points: 0, upgradedTo: null };
      }

      const tiers = await tx.select().from(membershipTiers);
      const [m] = await tx.select().from(memberships).where(eq(memberships.customerId, customerId));
      const currentTier = tiers.find((x) => x.id === m?.tierId) ?? tiers.sort((a, b) => a.rank - b.rank)[0];

      const points = pointsForBill(net, currentTier);
      if (points > 0) {
        await tx.insert(pointsLedger).values({
          customerId,
          type: "earn",
          points,
          reason: `POS บิล ${v.billNo}`,
          transactionId: t.id,
          branchId: branch.id,
        });
      }

      const since = new Date(Date.now() - TIER_WINDOW_DAYS * 86_400_000);
      const [{ spend }] = await tx
        .select({ spend: sql<number>`coalesce(sum(${transactions.netAmountSatang}), 0)` })
        .from(transactions)
        .where(and(eq(transactions.customerId, customerId), gte(transactions.occurredAt, since)));
      const target = pickTier(tiers, Number(spend));
      let upgradedTo: string | null = null;
      if (m && target.rank > currentTier.rank) {
        await tx.update(memberships).set({ tierId: target.id, tierChangedAt: new Date() }).where(eq(memberships.id, m.id));
        upgradedTo = target.name;
      }

      return { duplicate: false as const, transactionId: t.id, points, upgradedTo };
    });

    if (!result.duplicate) {
      await logAudit({
        userId: null,
        action: "pos.transaction.ingest",
        entity: "transaction",
        entityId: result.transactionId,
        branchId: branch.id,
        details: { billNo: v.billNo, customerId, amount: v.netAmountBaht, points: result.points, upgradedTo: result.upgradedTo },
      });
    }
    await logIntegrationEvent({
      source: "pos",
      eventType: "transaction.ingest",
      externalId: `${branch.code}:${v.billNo}`,
      status: result.duplicate ? "duplicate" : "processed",
      summary: result.duplicate
        ? `Duplicate POS bill ${v.billNo} ignored`
        : `POS bill ${v.billNo} (${v.netAmountBaht} THB)${result.points > 0 ? ` · +${result.points} pts` : ""}`,
    });

    return NextResponse.json({
      ok: true,
      duplicate: result.duplicate,
      transactionId: result.transactionId,
      memberMatched: customerId !== null,
      pointsEarned: result.points,
      upgradedTo: result.upgradedTo,
    });
  } catch (e) {
    const err = e as { code?: string; cause?: { code?: string } };
    if (err?.code === "23505" || err?.cause?.code === "23505") {
      return NextResponse.json({ ok: true, duplicate: true });
    }
    throw e;
  }
}
