import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { branches, kdsQueueEvents } from "@/db/schema";
import { QUEUE_ACTIONS, transitionQueueStatus, isQueueStatus } from "@/lib/kds-queue";
import { verifyIntegrationKey } from "@/lib/kds-auth";

const bodySchema = z.object({
  action: z.enum(QUEUE_ACTIONS),
  expectedStatus: z.string().optional(),
});
const noStore = { "Cache-Control": "no-store" };

export async function PATCH(request: Request, context: { params: Promise<{ eventId: string }> }) {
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
  if (!verifyIntegrationKey(request.headers.get("x-integration-key"), row.branchCode)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: noStore });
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
  }).where(and(eq(kdsQueueEvents.id, eventId), eq(kdsQueueEvents.status, current.status))).returning();
  if (!updated) {
    const [latest] = await db.select({ status: kdsQueueEvents.status }).from(kdsQueueEvents).where(eq(kdsQueueEvents.id, eventId)).limit(1);
    return NextResponse.json({ error: "STALE_STATUS", currentStatus: latest?.status ?? null }, { status: 409, headers: noStore });
  }
  return NextResponse.json({ ok: true, event: updated }, { headers: noStore });
}
