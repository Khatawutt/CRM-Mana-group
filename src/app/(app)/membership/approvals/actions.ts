"use server";

import { revalidatePath } from "next/cache";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { memberships, pointAdjustmentRequests, pointsLedger } from "@/db/schema";
import { requirePermission, type CurrentUser } from "@/lib/session";
import { logAudit } from "@/lib/audit";
import { ensureLaunchPointsReset } from "@/lib/points-reset";

export type ApprovalState = { error?: string; ok?: string } | null;

export async function reviewPointRequestAction(_prev: ApprovalState, fd: FormData): Promise<ApprovalState> {
  let user: CurrentUser;
  try {
    user = await requirePermission("points.adjust");
  } catch (e) {
    return { error: (e as Error).message };
  }

  const id = Number(fd.get("requestId"));
  const decision = String(fd.get("decision") ?? "");
  const reviewNote = String(fd.get("reviewNote") ?? "").trim() || null;
  if (!id || (decision !== "approve" && decision !== "reject")) return { error: "คำสั่งไม่ถูกต้อง" };
  if (decision === "reject" && (!reviewNote || reviewNote.length < 3)) {
    return { error: "กรุณาระบุเหตุผลในการปฏิเสธ (อย่างน้อย 3 ตัวอักษร)" };
  }

  await ensureLaunchPointsReset();
  const result = await db.transaction(async (tx) => {
    const [req] = await tx
      .select()
      .from(pointAdjustmentRequests)
      .where(and(eq(pointAdjustmentRequests.id, id), eq(pointAdjustmentRequests.status, "pending")));
    if (!req) return { error: "คำขอนี้ถูกดำเนินการไปแล้วหรือไม่พบ" } as const;

    if (decision === "reject") {
      await tx
        .update(pointAdjustmentRequests)
        .set({ status: "rejected", reviewedById: user.id, reviewNote, reviewedAt: new Date() })
        .where(eq(pointAdjustmentRequests.id, id));
      return { customerId: req.customerId, status: "rejected" as const, points: req.points };
    }

    // Serialize point balance update on the member row.
    await tx.select({ id: memberships.id }).from(memberships).where(eq(memberships.customerId, req.customerId)).for("update");
    const [{ balance }] = await tx
      .select({ balance: sql<number>`coalesce(sum(${pointsLedger.points}), 0)` })
      .from(pointsLedger)
      .where(eq(pointsLedger.customerId, req.customerId));
    if (Number(balance) + req.points < 0) {
      return { error: `แต้มคงเหลือไม่พอ (มี ${Number(balance)} แต้ม)` } as const;
    }

    const [ledger] = await tx
      .insert(pointsLedger)
      .values({
        customerId: req.customerId,
        type: "adjust",
        points: req.points,
        reason: `อนุมัติคำขอ #${req.id}: ${req.reason}` + (reviewNote ? ` (${reviewNote})` : ""),
        branchId: req.branchId,
        createdById: user.id,
      })
      .returning({ id: pointsLedger.id });

    await tx
      .update(pointAdjustmentRequests)
      .set({ status: "approved", reviewedById: user.id, reviewNote, ledgerId: ledger.id, reviewedAt: new Date() })
      .where(eq(pointAdjustmentRequests.id, id));

    return { customerId: req.customerId, status: "approved" as const, points: req.points, ledgerId: ledger.id };
  });

  if ("error" in result) return { error: result.error };

  await logAudit({
    userId: user.id,
    action: result.status === "approved" ? "points.adjust.approve" : "points.adjust.reject",
    entity: "customer",
    entityId: result.customerId,
    details: { requestId: id, points: result.points, reviewNote },
  });
  revalidatePath("/membership/approvals");
  revalidatePath("/membership");
  revalidatePath(`/customers/${result.customerId}`);
  return { ok: result.status === "approved" ? "อนุมัติและปรับแต้มแล้ว" : "ปฏิเสธคำขอแล้ว" };
}
