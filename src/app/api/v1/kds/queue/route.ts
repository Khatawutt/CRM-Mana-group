import { NextResponse } from "next/server";
import { and, desc, eq, lt, or } from "drizzle-orm";
import { db } from "@/db";
import { branches, kdsQueueEvents } from "@/db/schema";
import { isQueueStatus, projectKdsDisplayEvent } from "@/lib/kds-queue";
import type { KdsQueueStatus } from "@/db/schema";
import { authorizeBranchQueueKey, canReadQueue } from "@/lib/kds-auth";
import { getCurrentUser } from "@/lib/session";

const noStore = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  const url = new URL(request.url);
  const branchCode = url.searchParams.get("branchCode")?.trim().toUpperCase();
  const statusParam = url.searchParams.get("status");
  const rawLimit = url.searchParams.get("limit");
  const cursor = url.searchParams.get("cursor");
  if (!branchCode) return NextResponse.json({ error: "branchCode is required" }, { status: 400, headers: noStore });
  if (!/^[A-Z0-9_]+$/.test(branchCode)) return NextResponse.json({ error: "Invalid branchCode" }, { status: 400, headers: noStore });
  const providedKey = request.headers.get("x-integration-key");
  const keyAuth = providedKey === null ? null : authorizeBranchQueueKey(providedKey, branchCode);
  if (keyAuth === "unauthorized") return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: noStore });
  if (keyAuth === "forbidden") return NextResponse.json({ error: "Branch access denied" }, { status: 403, headers: noStore });
  const user = providedKey === null ? await getCurrentUser() : null;
  if (providedKey === null && !user) return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: noStore });
  if (user && user.role === "owner") {
    // Owner can review all branches, but cannot mutate queue state.
  } else if (user && user.role !== "bom" && user.role !== "staff" && user.role !== "supervisor") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403, headers: noStore });
  }
  if (statusParam && !isQueueStatus(statusParam)) return NextResponse.json({ error: "Invalid status" }, { status: 400, headers: noStore });
  if (rawLimit && !/^\d+$/.test(rawLimit)) return NextResponse.json({ error: "Invalid limit" }, { status: 400, headers: noStore });
  const limit = Math.min(Math.max(rawLimit ? Number(rawLimit) : 50, 1), 100);

  let cursorValue: { createdAt: string; id: number } | null = null;
  if (cursor) {
    try {
      const value = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as { createdAt?: unknown; id?: unknown };
      if (typeof value.createdAt !== "string" || !Number.isSafeInteger(value.id) || Number(value.id) < 1 || Number.isNaN(Date.parse(value.createdAt))) throw new Error("invalid cursor");
      cursorValue = { createdAt: value.createdAt, id: Number(value.id) };
    } catch {
      return NextResponse.json({ error: "Invalid cursor" }, { status: 400, headers: noStore });
    }
  }

  const [branch] = await db.select({ id: branches.id, code: branches.code }).from(branches).where(eq(branches.code, branchCode)).limit(1);
  if (!branch) return NextResponse.json({ error: "Unknown branchCode" }, { status: 404, headers: noStore });
  if (user && !canReadQueue(user.role, user.branchId, branch.id)) return NextResponse.json({ error: "Branch access denied" }, { status: 403, headers: noStore });

  const filters = [eq(kdsQueueEvents.branchId, branch.id)];
  if (statusParam) filters.push(eq(kdsQueueEvents.status, statusParam as KdsQueueStatus));
  if (cursorValue) {
    const at = new Date(cursorValue.createdAt);
    filters.push(or(lt(kdsQueueEvents.createdAt, at), and(eq(kdsQueueEvents.createdAt, at), lt(kdsQueueEvents.id, cursorValue.id)))!);
  }
  const rows = await db.select({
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
  }).from(kdsQueueEvents).where(and(...filters))
    .orderBy(desc(kdsQueueEvents.createdAt), desc(kdsQueueEvents.id)).limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  const nextCursor = rows.length > limit && last
    ? Buffer.from(JSON.stringify({ createdAt: last.createdAt.toISOString(), id: last.id })).toString("base64url")
    : null;
  return NextResponse.json({ branchCode: branch.code, items: page.map((row) => projectKdsDisplayEvent(row, branch.code)), nextCursor }, { headers: noStore });
}
