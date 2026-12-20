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
  bangkokCurrentYearMonth,
  bangkokTodayDateKey,
  fetchAppsScriptJson,
  getLegacyKdsBranchConfig,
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
  if (!can(user.role, "kds.reports")) {
    return NextResponse.json({ error: "เฉพาะ Supervisor, BOM หรือ Owner เท่านั้นที่ดูรายงานปิดรอบได้" }, { status: 403, headers: noStore });
  }

  const url = new URL(request.url);
  const type = url.searchParams.get("type") === "monthly" ? "monthly" : "daily";
  const resolved = await resolveBranch(url.searchParams.get("branchCode"), user.branchId);
  if ("error" in resolved) {
    return NextResponse.json({ error: resolved.error }, { status: resolved.status, headers: noStore });
  }
  const { branch } = resolved;
  if (!canReadQueue(user.role, user.branchId, branch.id)) {
    return NextResponse.json({ error: "Branch access denied" }, { status: 403, headers: noStore });
  }

  const cfg = getLegacyKdsBranchConfig(branch.code);
  if (!cfg.scriptUrl) {
    return NextResponse.json(
      { configured: false, branchCode: branch.code, hasServerToken: false, summary: null },
      { headers: noStore },
    );
  }

  let query = "";
  if (type === "daily") {
    const date = url.searchParams.get("date")?.trim() || bangkokTodayDateKey();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return NextResponse.json({ error: "Invalid date format (YYYY-MM-DD)" }, { status: 400, headers: noStore });
    }
    query = `?action=getDailySalesSummary&date=${encodeURIComponent(date)}`;
  } else {
    const cur = bangkokCurrentYearMonth();
    const year = Number(url.searchParams.get("year") ?? cur.year);
    const month = Number(url.searchParams.get("month") ?? cur.month);
    if (!Number.isInteger(year) || year < 2020 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) {
      return NextResponse.json({ error: "Invalid year or month" }, { status: 400, headers: noStore });
    }
    query = `?action=getMonthlySalesSummary&year=${year}&month=${month}`;
  }

  try {
    const data = await fetchAppsScriptJson(`${cfg.scriptUrl}${query}`);
    if (data.status !== "success" || !data.summary) {
      return NextResponse.json(
        { error: translateLegacyKdsError(String(data.message ?? "")), configured: true, branchCode: branch.code },
        { status: 502, headers: noStore },
      );
    }
    return NextResponse.json(
      {
        configured: true,
        branchCode: branch.code,
        hasServerToken: Boolean(cfg.actionToken),
        summary: data.summary,
      },
      { headers: noStore },
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "โหลดสรุปยอดขายไม่สำเร็จ";
    return NextResponse.json({ error: msg, configured: true, branchCode: branch.code }, { status: 502, headers: noStore });
  }
}

const closeSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("closeDailySales"),
    branchCode: z.string().trim().min(1),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    actionToken: z.string().trim().max(200).optional(),
  }),
  z.object({
    action: z.literal("closeMonthlySales"),
    branchCode: z.string().trim().min(1),
    year: z.number().int().min(2020).max(2100),
    month: z.number().int().min(1).max(12),
    actionToken: z.string().trim().max(200).optional(),
  }),
]);

export async function POST(request: Request) {
  if (!hasSameOrigin(request)) {
    return NextResponse.json({ error: "Invalid origin" }, { status: 403, headers: noStore });
  }
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: noStore });
  if (!can(user.role, "kds.manage")) {
    return NextResponse.json({ error: "เฉพาะ Supervisor ของสาขาหรือ BOM เท่านั้นที่ปิดรอบการขายได้" }, { status: 403, headers: noStore });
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
  const parsed = closeSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid close request" }, { status: 400, headers: noStore });
  }

  const resolved = await resolveBranch(parsed.data.branchCode, user.branchId);
  if ("error" in resolved) {
    return NextResponse.json({ error: resolved.error }, { status: resolved.status, headers: noStore });
  }
  const { branch } = resolved;
  if (!canMutateQueue(user.role, user.branchId, branch.id)) {
    return NextResponse.json({ error: "Branch access denied" }, { status: 403, headers: noStore });
  }

  const cfg = getLegacyKdsBranchConfig(branch.code);
  if (!cfg.scriptUrl) {
    return NextResponse.json({ error: "สาขานี้ยังไม่ได้เชื่อมระบบ KDS Sheets เดิม" }, { status: 400, headers: noStore });
  }

  const token = cfg.actionToken || parsed.data.actionToken || "";
  if (!token) {
    return NextResponse.json({ error: "TOKEN_REQUIRED" }, { status: 428, headers: noStore });
  }

  const upstreamPayload =
    parsed.data.action === "closeDailySales"
      ? { action: "closeDailySales", date: parsed.data.date, token }
      : { action: "closeMonthlySales", year: parsed.data.year, month: parsed.data.month, token };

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
      action: parsed.data.action === "closeDailySales" ? "kds.sales.close_daily" : "kds.sales.close_monthly",
      entity: "kds_sales_closing",
      entityId:
        parsed.data.action === "closeDailySales"
          ? parsed.data.date
          : `${parsed.data.year}-${String(parsed.data.month).padStart(2, "0")}`,
      branchId: branch.id,
      details: {
        branchCode: branch.code,
        action: parsed.data.action,
      },
    });

    return NextResponse.json({ ok: true, summary: result.summary ?? null }, { headers: noStore });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "ปิดรอบการขายไม่สำเร็จ";
    return NextResponse.json({ error: msg }, { status: 502, headers: noStore });
  }
}
