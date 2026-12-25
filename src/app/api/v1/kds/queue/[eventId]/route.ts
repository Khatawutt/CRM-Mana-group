import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { branches, kdsQueueEvents } from "@/db/schema";
import { QUEUE_ACTIONS, transitionQueueStatus, isQueueStatus, projectKdsDisplayEvent } from "@/lib/kds-queue";
import { authorizeBranchQueueKey, canMutateQueue, hasSameOrigin } from "@/lib/kds-auth";
import { getCurrentUser } from "@/lib/session";

const bodySchema = z.object({
  action: z.enum(QUEUE_ACTIONS),
  expectedStatus: z.string().optional(),
});
const noStore = { "Cache-Control": "no-store" };

export async function PATCH(request: Request, context: { params: Promise<{ eventId: string }> }) {
  const providedKey = request.headers.get("x-integration-key");
  let user: Awaited<ReturnType<typeof getCurrentUser>> = null;
  if (providedKey === null) {
    if (!hasSameOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403, headers: noStore });
    user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: noStore });
    if (user.role === "owner") return NextResponse.json({ error: "Read-only role" }, { status: 403, headers: noStore });
  }
  const { eventId: rawId } = await context.params;
  const eventId = Number(rawId);
  if (!Number.isSafeInteger(eventId) || eventId < 1) return NextResponse.json({ error: "Invalid eventId" }, { status: 400, headers: noStore });
  let raw: unknown;
  try { raw = await request.json(); } catch { return NextResponse.json({ error: "Invalid JSON body" }, { status: 400, headers: noStore }); }
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success || (parsed.data.expectedStatus !== undefined && !isQueueStatus(parsed.data.expectedStatus))) {
    return NextResponse.json({ error: "Invalid update" }, { status: 400, headers: noStore });
  }

  const [row] = await db.select({ event: kdsQueueEvents, branchCode: branches.code })
    .from(kdsQueueEvents).innerJoin(branches, eq(kdsQueueEvents.branchId, branches.id))
    .where(eq(kdsQueueEvents.id, eventId)).limit(1);
  if (!row) return NextResponse.json({ error: "Queue event not found" }, { status: 404, headers: noStore });
  if (providedKey !== null) {
    const keyAuth = authorizeBranchQueueKey(providedKey, row.branchCode);
    if (keyAuth === "unauthorized") return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: noStore });
    if (keyAuth === "forbidden") return NextResponse.json({ error: "Branch access denied" }, { status: 403, headers: noStore });
  } else if (user && !canMutateQueue(user.role, user.branchId, row.event.branchId)) {
    return NextResponse.json({ error: "Branch access denied" }, { status: 403, headers: noStore });
  }
  const current = row.event;
  if (parsed.data.expectedStatus && parsed.data.expectedStatus !== current.status) {
    return NextResponse.json({ error: "STALE_STATUS", currentStatus: current.status }, { status: 409, headers: noStore });
  }
  const status = transitionQueueStatus(current.status, parsed.data.action);
  if (!status) return NextResponse.json({ error: "INVALID_TRANSITION", currentStatus: current.status }, { status: 409, headers: noStore });
  const now = new Date();
  const [updated] = await db.update(kdsQueueEvents).set({
    status,
    updatedAt: now,
    ...(status === "acknowledged" ? { acknowledgedAt: now } : {}),
    ...(status === "done" ? { doneAt: now } : {}),
  }).where(and(eq(kdsQueueEvents.id, eventId), eq(kdsQueueEvents.status, current.status))).returning({
    id: kdsQueueEvents.id,
    eventType: kdsQueueEvents.eventType,
    externalId: kdsQueueEvents.externalId,
    displayName: kdsQueueEvents.displayName,
    room: kdsQueueEvents.room,
    partySize: kdsQueueEvents.partySize,
    pickupDate: kdsQueueEvents.pickupDate,
    pickupSlot: kdsQueueEvents.pickupSlot,
    items: kdsQueueEvents.items,
    status: kdsQueueEvents.status,
    requestedAt: kdsQueueEvents.requestedAt,
    acknowledgedAt: kdsQueueEvents.acknowledgedAt,
    doneAt: kdsQueueEvents.doneAt,
    createdAt: kdsQueueEvents.createdAt,
    updatedAt: kdsQueueEvents.updatedAt,
  });
  if (!updated) {
    const [latest] = await db.select({ status: kdsQueueEvents.status }).from(kdsQueueEvents).where(eq(kdsQueueEvents.id, eventId)).limit(1);
    return NextResponse.json({ error: "STALE_STATUS", currentStatus: latest?.status ?? null }, { status: 409, headers: noStore });
  }
  return NextResponse.json({ ok: true, event: projectKdsDisplayEvent(updated, row.branchCode) }, { headers: noStore });
}
