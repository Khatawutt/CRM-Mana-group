import { NextResponse } from "next/server";
import { and, desc, eq, lt, or } from "drizzle-orm";
import { db } from "@/db";
import { branches, kdsQueueEvents } from "@/db/schema";
import { isQueueStatus } from "@/lib/kds-queue";
import type { KdsQueueStatus } from "@/db/schema";
import { verifyIntegrationKey } from "@/lib/kds-auth";

const noStore = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  const url = new URL(request.url);
  const branchCode = url.searchParams.get("branchCode")?.trim().toUpperCase();
  const statusParam = url.searchParams.get("status");
  const rawLimit = url.searchParams.get("limit");
  const cursor = url.searchParams.get("cursor");
  if (!branchCode) return NextResponse.json({ error: "branchCode is required" }, { status: 400, headers: noStore });
  if (!verifyIntegrationKey(request.headers.get("x-integration-key"), branchCode)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: noStore });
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

  const filters = [eq(kdsQueueEvents.branchId, branch.id)];
  if (statusParam) filters.push(eq(kdsQueueEvents.status, statusParam as KdsQueueStatus));
  if (cursorValue) {
    const at = new Date(cursorValue.createdAt);
    filters.push(or(lt(kdsQueueEvents.createdAt, at), and(eq(kdsQueueEvents.createdAt, at), lt(kdsQueueEvents.id, cursorValue.id)))!);
  }
  const rows = await db.select().from(kdsQueueEvents).where(and(...filters))
    .orderBy(desc(kdsQueueEvents.createdAt), desc(kdsQueueEvents.id)).limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  const nextCursor = rows.length > limit && last
    ? Buffer.from(JSON.stringify({ createdAt: last.createdAt.toISOString(), id: last.id })).toString("base64url")
    : null;
  return NextResponse.json({ branchCode: branch.code, items: page, nextCursor }, { headers: noStore });
}
