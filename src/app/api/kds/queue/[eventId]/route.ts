import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { branches, kdsQueueEvents } from "@/db/schema";
import { QUEUE_ACTIONS, transitionQueueStatus, isQueueStatus, projectKdsDisplayEvent } from "@/lib/kds-queue";
import { canMutateQueue, hasSameOrigin } from "@/lib/kds-auth";
import { can } from "@/lib/permissions";
import { verifyCsrfToken } from "@/lib/csrf";
import { logAudit } from "@/lib/audit";
import { getCurrentUser } from "@/lib/session";

const bodySchema = z.object({
  action: z.enum(QUEUE_ACTIONS),
  expectedStatus: z.string().optional(),
});
const noStore = { "Cache-Control": "no-store" };

export async function PATCH(request: Request, context: { params: Promise<{ eventId: string }> }) {
  if (!hasSameOrigin(request)) {
    return NextResponse.json({ error: "Invalid origin" }, { status: 403, headers: noStore });
  }
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: noStore });
  if (!can(user.role, "kds.transition")) {
    return NextResponse.json({ error: "Read-only role" }, { status: 403, headers: noStore });
  }
  if (!verifyCsrfToken(request.headers.get("x-csrf-token"), user.id)) {
    return NextResponse.json({ error: "Invalid CSRF token" }, { status: 403, headers: noStore });
  }

  const { eventId: rawId } = await context.params;
  const eventId = Number(rawId);
  if (!Number.isSafeInteger(eventId) || eventId < 1) {
    return NextResponse.json({ error: "Invalid eventId" }, { status: 400, headers: noStore });
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400, headers: noStore });
  }
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success || (parsed.data.expectedStatus !== undefined && !isQueueStatus(parsed.data.expectedStatus))) {
    return NextResponse.json({ error: "Invalid update" }, { status: 400, headers: noStore });
  }
  if (parsed.data.action === "cancel" && !can(user.role, "kds.manage")) {
    return NextResponse.json({ error: "เฉพาะ Supervisor หรือ BOM เท่านั้นที่ยกเลิกคิวได้" }, { status: 403, headers: noStore });
  }

  const [row] = await db.select({ event: kdsQueueEvents, branchCode: branches.code })
    .from(kdsQueueEvents)
    .innerJoin(branches, eq(kdsQueueEvents.branchId, branches.id))
    .where(eq(kdsQueueEvents.id, eventId))
    .limit(1);
  if (!row) return NextResponse.json({ error: "Queue event not found" }, { status: 404, headers: noStore });

  if (!canMutateQueue(user.role, user.branchId, row.event.branchId)) {
    return NextResponse.json({ error: "Branch access denied" }, { status: 403, headers: noStore });
  }

  const current = row.event;
  if (parsed.data.expectedStatus && parsed.data.expectedStatus !== current.status) {
    return NextResponse.json({ error: "STALE_STATUS", currentStatus: current.status }, { status: 409, headers: noStore });
  }
  const next = transitionQueueStatus(current.status, parsed.data.action);
  if (!next) {
    return NextResponse.json({ error: "INVALID_TRANSITION", currentStatus: current.status }, { status: 409, headers: noStore });
  }

  const now = new Date();
  const [updated] = await db.update(kdsQueueEvents).set({
    status: next,
    updatedAt: now,
    ...(next === "acknowledged" ? { acknowledgedAt: now } : {}),
    ...(next === "done" ? { doneAt: now } : {}),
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

  await logAudit({
    userId: user.id,
    action: "kds.queue.transition",
    entity: "kds_queue_event",
    entityId: eventId,
    branchId: row.event.branchId,
    details: {
      eventType: row.event.eventType,
      from: current.status,
      to: next,
      action: parsed.data.action,
    },
  });

  return NextResponse.json({ ok: true, event: projectKdsDisplayEvent(updated, row.branchCode) }, { headers: noStore });
}
