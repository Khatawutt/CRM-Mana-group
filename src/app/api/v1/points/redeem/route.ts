import { NextResponse } from "next/server";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { branches, customers, pointsLedger, rewards } from "@/db/schema";
import { verifyApiKey } from "@/lib/api-auth";
import { logAudit } from "@/lib/audit";
import { logIntegrationEvent } from "@/lib/integration-events";
import { bangkokToday, redeemBlocker } from "@/lib/membership";
import { ensureLaunchPointsReset } from "@/lib/points-reset";

const redeemApiSchema = z.object({
  memberCode: z.string().trim().min(1).optional(),
  customerId: z.number().int().positive().optional(),
  rewardCode: z.string().trim().min(1).optional(),
  rewardId: z.number().int().positive().optional(),
  branchCode: z.string().trim().min(1),
  idempotencyKey: z.string().trim().min(3).max(80).optional(),
  note: z.string().trim().max(150).optional(),
});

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

  const parsed = redeemApiSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid payload" }, { status: 400 });
  }
  const v = parsed.data;
  if (!v.memberCode && !v.customerId) {
    return NextResponse.json({ error: "memberCode or customerId is required" }, { status: 400 });
  }
  if (!v.rewardCode && !v.rewardId) {
    return NextResponse.json({ error: "rewardCode or rewardId is required" }, { status: 400 });
  }

  const [branch] = await db.select().from(branches).where(eq(branches.code, v.branchCode.toUpperCase()));
  if (!branch) return NextResponse.json({ error: `Unknown branchCode: ${v.branchCode}` }, { status: 404 });

  const [customer] = v.customerId
    ? await db.select().from(customers).where(eq(customers.id, v.customerId))
    : await db.select().from(customers).where(eq(customers.code, v.memberCode!.toUpperCase()));
  if (!customer) return NextResponse.json({ error: "Member not found" }, { status: 404 });

  const [reward] = v.rewardId
    ? await db.select().from(rewards).where(eq(rewards.id, v.rewardId))
    : await db.select().from(rewards).where(eq(rewards.code, v.rewardCode!.toUpperCase()));
  if (!reward) return NextResponse.json({ error: "Reward not found" }, { status: 404 });

  const idempTag = v.idempotencyKey ? `[ref:${v.idempotencyKey}]` : null;
  const today = bangkokToday();

  await ensureLaunchPointsReset();
  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`select id from customers where id = ${customer.id} for update`);

    if (idempTag) {
      const [dup] = await tx
        .select({ id: pointsLedger.id })
        .from(pointsLedger)
        .where(and(eq(pointsLedger.customerId, customer.id), eq(pointsLedger.type, "redeem"), sql`${pointsLedger.reason} like ${`%${idempTag}%`}`))
        .limit(1);
      if (dup) return { ok: true as const, duplicate: true as const, ledgerId: dup.id, remainingPoints: null };
    }

    const [{ balance }] = await tx
      .select({ balance: sql<number>`coalesce(sum(${pointsLedger.points}), 0)` })
      .from(pointsLedger)
      .where(eq(pointsLedger.customerId, customer.id));
    const bal = Number(balance);
    const blocker = redeemBlocker(reward, bal, today);
    if (blocker) return { ok: false as const, error: blocker };

    const reasonParts = [`API แลก ${reward.name}`, idempTag, v.note].filter(Boolean);
    const [entry] = await tx
      .insert(pointsLedger)
      .values({
        customerId: customer.id,
        type: "redeem",
        points: -reward.pointsCost,
        reason: reasonParts.join(" · "),
        branchId: branch.id,
      })
      .returning({ id: pointsLedger.id });

    return { ok: true as const, duplicate: false as const, ledgerId: entry.id, remainingPoints: bal - reward.pointsCost };
  });

  if (!result.ok) {
    await logIntegrationEvent({
      source: "api",
      eventType: "points.redeem",
      externalId: v.idempotencyKey ?? customer.code,
      status: "rejected",
      summary: result.error,
    });
    return NextResponse.json({ error: result.error }, { status: 400 });
  }

  if (!result.duplicate) {
    await logAudit({
      userId: null,
      action: "api.points.redeem",
      entity: "customer",
      entityId: customer.id,
      branchId: branch.id,
      details: { rewardCode: reward.code, points: -reward.pointsCost, ledgerId: result.ledgerId, idempotencyKey: v.idempotencyKey ?? null },
    });
  }
  await logIntegrationEvent({
    source: "api",
    eventType: "points.redeem",
    externalId: v.idempotencyKey ?? `${customer.code}:${result.ledgerId}`,
    status: result.duplicate ? "duplicate" : "processed",
    summary: result.duplicate ? `Duplicate redeem ignored (${v.idempotencyKey})` : `${customer.code} redeemed ${reward.code} (-${reward.pointsCost} pts)`,
  });

  return NextResponse.json({
    ok: true,
    duplicate: result.duplicate,
    ledgerId: result.ledgerId,
    memberCode: customer.code,
    rewardCode: reward.code,
    pointsSpent: reward.pointsCost,
    memberPriceBaht: reward.memberPriceSatang / 100,
    remainingPoints: result.remainingPoints,
  });
}
