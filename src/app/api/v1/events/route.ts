import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { branches, kdsQueueEvents } from "@/db/schema";
import { queueEventSchema, canonicalPayloadHash, compareIdempotencyHash, hasBookingPreorderItems, isCookieOrderPaid } from "@/lib/kds-queue";
import { verifyIntegrationKey } from "@/lib/kds-auth";

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = queueEventSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid event", issues: parsed.error.issues }, { status: 400 });
  }

  const event = parsed.data;
  if (!verifyIntegrationKey(request.headers.get("x-integration-key"), event.branchCode)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const [branch] = await db.select({ id: branches.id }).from(branches).where(eq(branches.code, event.branchCode)).limit(1);
  if (!branch) return NextResponse.json({ error: "Unknown branchCode" }, { status: 404 });
  if (!isCookieOrderPaid(event)) return NextResponse.json({ error: "COOKIE_ORDER_NOT_PAID" }, { status: 422 });
  if (!hasBookingPreorderItems(event)) return NextResponse.json({ ok: true, skipped: true, reason: "NO_PREORDER_ITEMS" }, { status: 200 });

  const payloadHash = canonicalPayloadHash(event);
  const values = {
    eventType: event.eventType,
    source: event.source,
    idempotencyKey: event.idempotencyKey,
    payloadHash,
    branchId: branch.id,
    externalId: event.externalId ?? null,
    displayName: event.displayName,
    room: event.room ?? null,
    partySize: event.partySize ?? null,
    pickupDate: event.pickupDate ?? null,
    pickupSlot: event.pickupSlot ?? null,
    items: event.items ?? [],
    paymentStatus: event.paymentStatus ?? null,
    requestedAt: event.requestedAt ? new Date(event.requestedAt) : new Date(),
    note: event.note ?? null,
  };

  try {
    const [created] = await db.insert(kdsQueueEvents).values(values).returning({ id: kdsQueueEvents.id, status: kdsQueueEvents.status });
    return NextResponse.json({ ok: true, duplicate: false, eventId: created.id, status: created.status }, { status: 201 });
  } catch (error) {
    const err = error as { code?: string; cause?: { code?: string } };
    if (err.code !== "23505" && err.cause?.code !== "23505") throw error;
    const [existing] = await db.select({ id: kdsQueueEvents.id, payloadHash: kdsQueueEvents.payloadHash, status: kdsQueueEvents.status })
      .from(kdsQueueEvents)
      .where(and(eq(kdsQueueEvents.source, event.source), eq(kdsQueueEvents.idempotencyKey, event.idempotencyKey)))
      .limit(1);
    if (!existing) throw error;
    if (compareIdempotencyHash(existing.payloadHash, payloadHash) === "conflict") {
      return NextResponse.json({ error: "IDEMPOTENCY_CONFLICT" }, { status: 409 });
    }
    return NextResponse.json({ ok: true, duplicate: true, eventId: existing.id, status: existing.status }, { status: 200 });
  }
}
