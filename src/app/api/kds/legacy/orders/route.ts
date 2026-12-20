import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { branches } from "@/db/schema";
import { canMutateQueue, canReadQueue, hasSameOrigin } from "@/lib/kds-auth";
import { can } from "@/lib/permissions";
import { verifyCsrfToken } from "@/lib/csrf";
import { logAudit } from "@/lib/audit";
import { getCurrentUser } from "@/lib/session";
import {
  fetchAppsScriptJson,
  getLegacyKdsBranchConfig,
  normalizeLegacyOrders,
  translateLegacyKdsError,
} from "@/lib/kds-legacy";

const noStore = { "Cache-Control": "no-store" };

async function resolveBranch(branchCodeParam: string | null, userBranchId: number | null) {
  if (branchCodeParam) {
    const code = branchCodeParam.trim().toUpperCase();
    if (!/^[A-Z0-9_]+$/.test(code)) return { error: "Invalid branchCode", status: 400 as const };
    const [branch] = await db.select({ id: branches.id, code: branches.code }).from(branches).where(eq(branches.code, code)).limit(1);
    if (!branch) return { error: "Unknown branchCode", status: 404 as const };
    return { branch };
  }
  if (userBranchId !== null) {
    const [branch] = await db.select({ id: branches.id, code: branches.code }).from(branches).where(eq(branches.id, userBranchId)).limit(1);
    if (!branch) return { error: "No branch configured", status: 404 as const };
    return { branch };
  }
  const [branch] = await db.select({ id: branches.id, code: branches.code }).from(branches).orderBy(branches.id).limit(1);
  if (!branch) return { error: "No branch configured", status: 404 as const };
  return { branch };
}

export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: noStore });
  if (!can(user.role, "kds.view")) return NextResponse.json({ error: "Forbidden" }, { status: 403, headers: noStore });

  const url = new URL(request.url);
  const resolved = await resolveBranch(url.searchParams.get("branchCode"), user.branchId);
  if ("error" in resolved) {
    return NextResponse.json({ error: resolved.error }, { status: resolved.status, headers: noStore });
  }
  const { branch } = resolved;
  if (!canReadQueue(user.role, user.branchId, branch.id)) {
    return NextResponse.json({ error: "Branch access denied" }, { status: 403, headers: noStore });
  }

  const cfg = getLegacyKdsBranchConfig(branch.code);
  const canOpenSheet = can(user.role, "kds.reports");
  if (!cfg.scriptUrl) {
    return NextResponse.json(
      {
        configured: false,
        branchCode: branch.code,
        sheetUrl: canOpenSheet ? cfg.sheetUrl : null,
        hasServerToken: Boolean(cfg.actionToken),
        orders: [],
      },
      { headers: noStore },
    );
  }

  try {
    const data = await fetchAppsScriptJson(`${cfg.scriptUrl}?action=getOrders`);
    if (data.status !== "success") {
      return NextResponse.json(
        { error: translateLegacyKdsError(String(data.message ?? "")), configured: true, branchCode: branch.code },
        { status: 502, headers: noStore },
      );
    }
    const orders = normalizeLegacyOrders(data.orders);
    return NextResponse.json(
      {
        configured: true,
        branchCode: branch.code,
        sheetUrl: canOpenSheet ? cfg.sheetUrl : null,
        hasServerToken: Boolean(cfg.actionToken),
        orders,
      },
      { headers: noStore },
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "เชื่อมต่อระบบออเดอร์เดิมไม่สำเร็จ";
    return NextResponse.json({ error: msg, configured: true, branchCode: branch.code }, { status: 502, headers: noStore });
  }
}

const postSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("updateStatus"),
    branchCode: z.string().trim().min(1),
    status: z.enum(["Completed", "Cancelled"]),
    rowIndex: z.number().int().min(2).optional(),
    orderId: z.string().trim().max(120).optional(),
    reason: z.string().trim().max(200).optional(),
    actionToken: z.string().trim().max(200).optional(),
  }),
  z.object({
    action: z.literal("cancelItem"),
    branchCode: z.string().trim().min(1),
    rowIndex: z.number().int().min(2),
    orderId: z.string().trim().max(120).optional(),
    reason: z.string().trim().max(200).optional(),
    actionToken: z.string().trim().max(200).optional(),
  }),
]);

export async function POST(request: Request) {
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

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400, headers: noStore });
  }
  const parsed = postSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400, headers: noStore });
  }

  const resolved = await resolveBranch(parsed.data.branchCode, user.branchId);
  if ("error" in resolved) {
    return NextResponse.json({ error: resolved.error }, { status: resolved.status, headers: noStore });
  }
  const { branch } = resolved;
  if (!canMutateQueue(user.role, user.branchId, branch.id)) {
    return NextResponse.json({ error: "Branch access denied" }, { status: 403, headers: noStore });
  }

  // Cancelling items/orders requires supervisor or BOM (kds.manage)
  const isCancellation = parsed.data.action === "cancelItem" || parsed.data.status === "Cancelled";
  if (isCancellation && !can(user.role, "kds.manage")) {
    return NextResponse.json({ error: "เฉพาะ Supervisor หรือ BOM เท่านั้นที่ยกเลิกรายการได้" }, { status: 403, headers: noStore });
  }

  const cfg = getLegacyKdsBranchConfig(branch.code);
  if (!cfg.scriptUrl) {
    return NextResponse.json({ error: "สาขานี้ยังไม่ได้เชื่อมระบบ KDS Sheets เดิม" }, { status: 400, headers: noStore });
  }

  const token = cfg.actionToken || parsed.data.actionToken || "";
  if (!token) {
    return NextResponse.json({ error: "TOKEN_REQUIRED" }, { status: 428, headers: noStore });
  }

  const upstreamPayload: Record<string, unknown> =
    parsed.data.action === "cancelItem"
      ? {
          action: "cancelItem",
          rowIndex: parsed.data.rowIndex,
          orderId: parsed.data.orderId ?? "",
          reason: parsed.data.reason || "ลูกค้าไม่เอาแล้ว",
          token,
        }
      : {
          action: "updateStatus",
          status: parsed.data.status,
          rowIndex: parsed.data.rowIndex,
          orderId: parsed.data.orderId ?? "",
          reason: parsed.data.reason ?? "",
          token,
        };

  try {
    const result = await fetchAppsScriptJson(cfg.scriptUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(upstreamPayload),
    });
    if (result.status !== "success") {
      const msg = translateLegacyKdsError(String(result.message ?? ""));
      const authFailed = /KDS authorization failed/i.test(String(result.message ?? ""));
      return NextResponse.json({ error: msg, authFailed }, { status: authFailed ? 401 : 400, headers: noStore });
    }

    await logAudit({
      userId: user.id,
      action: parsed.data.action === "cancelItem" ? "kds.legacy.cancel_item" : "kds.legacy.update_status",
      entity: "kds_legacy_order",
      entityId: parsed.data.orderId || String(parsed.data.rowIndex ?? ""),
      branchId: branch.id,
      details: {
        action: parsed.data.action,
        status: parsed.data.action === "updateStatus" ? parsed.data.status : "Cancelled",
        rowIndex: parsed.data.rowIndex ?? null,
      },
    });

    return NextResponse.json({ ok: true }, { headers: noStore });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "อัปเดตออเดอร์ไม่สำเร็จ";
    return NextResponse.json({ error: msg }, { status: 502, headers: noStore });
  }
}
