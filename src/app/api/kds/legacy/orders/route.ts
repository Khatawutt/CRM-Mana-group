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
import { parseHotelIntake } from "@/lib/hotel-intake";
import {
  DEFAULT_SUPERVISOR_CANCEL_REASONS,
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
        reservationSheetUrl: canOpenSheet ? cfg.reservationSheetUrl : null,
        hasServerToken: Boolean(cfg.actionToken),
        supervisorCancelReasonOptions: [...DEFAULT_SUPERVISOR_CANCEL_REASONS],
        orders: [],
      },
      { headers: noStore },
    );
  }

  try {
    let syncResult: Record<string, unknown> | null = null;
    if (url.searchParams.get("sync") === "1") {
      try {
        syncResult = await fetchAppsScriptJson(`${cfg.scriptUrl}?action=syncReservations&refresh=1`);
      } catch (syncErr) {
        syncResult = {
          status: "error",
          message: syncErr instanceof Error ? syncErr.message : "ซิงก์คิวจองไม่สำเร็จ",
        };
      }
    }

    const data = await fetchAppsScriptJson(`${cfg.scriptUrl}?action=getOrders`);
    if (data.status !== "success") {
      return NextResponse.json(
        { error: translateLegacyKdsError(String(data.message ?? "")), configured: true, branchCode: branch.code },
        { status: 502, headers: noStore },
      );
    }
    const orders = normalizeLegacyOrders(data.orders);
    const supervisorCancelReasonOptions =
      Array.isArray(data.supervisorCancelReasonOptions) && data.supervisorCancelReasonOptions.length > 0
        ? data.supervisorCancelReasonOptions.map((r) => String(r))
        : [...DEFAULT_SUPERVISOR_CANCEL_REASONS];
    return NextResponse.json(
      {
        configured: true,
        branchCode: branch.code,
        sheetUrl: canOpenSheet ? cfg.sheetUrl : null,
        reservationSheetUrl: canOpenSheet ? cfg.reservationSheetUrl : null,
        hasServerToken: Boolean(cfg.actionToken),
        supervisorCancelReasonOptions,
        hotelIntake: parseHotelIntake(data.hotelIntake),
        ...(syncResult ? { syncResult } : {}),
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
    action: z.literal("acceptOrder"),
    branchCode: z.string().trim().min(1),
    rowIndex: z.number().int().min(2).optional(),
    orderId: z.string().trim().max(120).optional(),
    targetStatus: z.enum(["Preparing", "Scheduled"]).optional(),
    assignedTable: z.string().trim().max(40).optional(),
    kitchenNote: z.string().trim().max(200).optional(),
    actionToken: z.string().trim().max(200).optional(),
  }),
  z.object({
    action: z.literal("rejectOrder"),
    branchCode: z.string().trim().min(1),
    rowIndex: z.number().int().min(2).optional(),
    orderId: z.string().trim().max(120).optional(),
    reason: z.string().trim().min(2).max(200),
    supervisorName: z.string().trim().min(2).max(80),
    supervisorAcknowledged: z.literal(true),
    supervisorCode: z.string().trim().min(1).max(200),
  }),
  z.object({
    action: z.literal("updateStatus"),
    branchCode: z.string().trim().min(1),
    status: z.enum(["Scheduled", "Preparing", "Ready", "Completed", "Cancelled"]),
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
  z.object({
    action: z.literal("setHotelIntake"),
    branchCode: z.string().trim().min(1),
    open: z.boolean(),
    reason: z.string().trim().max(200).default(""),
    supervisorCode: z.string().trim().min(1).max(200),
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

  // Cancelling via cancelItem or legacy updateStatus(Cancelled) requires supervisor or BOM (kds.manage).
  // rejectOrder verifies fresh supervisorCode directly against Apps Script SUPERVISOR_CANCEL_CODE.
  const isDirectCancellation =
    parsed.data.action === "cancelItem" ||
    (parsed.data.action === "updateStatus" && parsed.data.status === "Cancelled");
  if (isDirectCancellation && !can(user.role, "kds.manage")) {
    return NextResponse.json({ error: "เฉพาะ Supervisor หรือ BOM เท่านั้นที่ยกเลิกรายการได้" }, { status: 403, headers: noStore });
  }

  if (parsed.data.action === "setHotelIntake" && !can(user.role, "kds.manage")) {
    return NextResponse.json(
      { error: "เฉพาะ Supervisor หรือ BOM เท่านั้นที่เปิด/ปิดรับออเดอร์โรงแรมได้" },
      { status: 403, headers: noStore },
    );
  }

  const cfg = getLegacyKdsBranchConfig(branch.code);
  if (!cfg.scriptUrl) {
    return NextResponse.json({ error: "สาขานี้ยังไม่ได้เชื่อมระบบ KDS Sheets เดิม" }, { status: 400, headers: noStore });
  }

  let upstreamPayload: Record<string, unknown>;
  if (parsed.data.action === "rejectOrder") {
    upstreamPayload = {
      action: "rejectOrder",
      rowIndex: parsed.data.rowIndex,
      orderId: parsed.data.orderId ?? "",
      reason: parsed.data.reason,
      supervisorName: parsed.data.supervisorName,
      supervisorAcknowledged: true,
      supervisorCode: parsed.data.supervisorCode,
    };
  } else if (parsed.data.action === "setHotelIntake") {
    // ชื่อผู้กดมาจากบัญชีที่ล็อกอิน ไม่รับจากหน้าจอ
    upstreamPayload = {
      action: "setHotelIntake",
      open: parsed.data.open,
      reason: parsed.data.reason,
      supervisorName: user.name,
      supervisorCode: parsed.data.supervisorCode,
      screen: "CRM KDS",
    };
  } else {
    const token = cfg.actionToken || parsed.data.actionToken || "";
    if (!token) {
      return NextResponse.json({ error: "TOKEN_REQUIRED" }, { status: 428, headers: noStore });
    }
    if (parsed.data.action === "acceptOrder") {
      upstreamPayload = {
        action: "acceptOrder",
        rowIndex: parsed.data.rowIndex,
        orderId: parsed.data.orderId ?? "",
        targetStatus: parsed.data.targetStatus ?? "Preparing",
        assignedTable: parsed.data.assignedTable ?? "",
        kitchenNote: parsed.data.kitchenNote ?? "",
        token,
      };
    } else if (parsed.data.action === "cancelItem") {
      upstreamPayload = {
        action: "cancelItem",
        rowIndex: parsed.data.rowIndex,
        orderId: parsed.data.orderId ?? "",
        reason: parsed.data.reason || "ลูกค้าไม่เอาแล้ว",
        token,
      };
    } else {
      upstreamPayload = {
        action: "updateStatus",
        status: parsed.data.status,
        rowIndex: parsed.data.rowIndex,
        orderId: parsed.data.orderId ?? "",
        reason: parsed.data.reason ?? "",
        token,
      };
    }
  }

  try {
    const result = await fetchAppsScriptJson(cfg.scriptUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(upstreamPayload),
    });
    if (result.status !== "success") {
      const rawMsg = String(result.message ?? "");
      const msg = translateLegacyKdsError(rawMsg);
      const authFailed = /KDS authorization failed/i.test(rawMsg);
      const supervisorAuthFailed = /Supervisor authorization failed/i.test(rawMsg);
      return NextResponse.json(
        { error: msg, authFailed, supervisorAuthFailed },
        { status: authFailed || supervisorAuthFailed ? 401 : 400, headers: noStore },
      );
    }

    if (parsed.data.action === "setHotelIntake") {
      const hotelIntake = parseHotelIntake(result.hotelIntake);
      try {
        await logAudit({
          userId: user.id,
          action: "kds.legacy.hotel_intake",
          entity: "kds_hotel_intake",
          entityId: branch.code,
          branchId: branch.id,
          details: { open: parsed.data.open, reason: parsed.data.reason || null, changed: result.changed === true },
        });
      } catch (auditErr) {
        // สวิตช์เปลี่ยนไปแล้วจริง ห้ามตอบว่าไม่สำเร็จ (Apps Script บันทึกไว้ในแท็บ Hotel Intake Log ด้วย)
        console.error("hotel intake audit failed", auditErr);
      }
      return NextResponse.json({ ok: true, changed: result.changed === true, hotelIntake }, { headers: noStore });
    }

    const auditAction =
      parsed.data.action === "acceptOrder"
        ? "kds.legacy.accept_order"
        : parsed.data.action === "rejectOrder"
          ? "kds.legacy.reject_order"
          : parsed.data.action === "cancelItem"
            ? "kds.legacy.cancel_item"
            : "kds.legacy.update_status";
    await logAudit({
      userId: user.id,
      action: auditAction,
      entity: "kds_legacy_order",
      entityId: parsed.data.orderId || String(parsed.data.rowIndex ?? ""),
      branchId: branch.id,
      details: {
        action: parsed.data.action,
        status:
          parsed.data.action === "updateStatus"
            ? parsed.data.status
            : parsed.data.action === "acceptOrder"
              ? String(result.orderStatus ?? parsed.data.targetStatus ?? "Preparing")
              : "Cancelled",
        queueNo: typeof result.queueNo === "string" ? result.queueNo : null,
        supervisorName: parsed.data.action === "rejectOrder" ? parsed.data.supervisorName : null,
        reason: parsed.data.action === "rejectOrder" ? parsed.data.reason : null,
        rowIndex: parsed.data.rowIndex ?? null,
      },
    });

    return NextResponse.json(
      {
        ok: true,
        ...(typeof result.queueNo === "string" ? { queueNo: result.queueNo } : {}),
        ...(typeof result.orderStatus === "string" ? { orderStatus: result.orderStatus } : {}),
        ...(typeof result.acceptedAt === "string" ? { acceptedAt: result.acceptedAt } : {}),
        ...(typeof result.assignedTable === "string" ? { assignedTable: result.assignedTable } : {}),
      },
      { headers: noStore },
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "อัปเดตออเดอร์ไม่สำเร็จ";
    return NextResponse.json({ error: msg }, { status: 502, headers: noStore });
  }
}
