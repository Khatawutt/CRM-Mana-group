"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { FEEDBACK_STATUSES, feedback } from "@/db/schema";
import { requirePermission } from "@/lib/session";
import { logAudit } from "@/lib/audit";

export async function updateFeedbackAction(fd: FormData) {
  const user = await requirePermission("feedback.manage");
  const id = Number(fd.get("id"));
  const status = String(fd.get("status") ?? "");
  const resolutionNote = String(fd.get("resolutionNote") ?? "").trim() || null;
  if (!id || !(FEEDBACK_STATUSES as readonly string[]).includes(status)) return;

  const [existing] = await db.select().from(feedback).where(eq(feedback.id, id));
  if (!existing) return;
  if (user.branchId && existing.branchId !== user.branchId) return;

  await db
    .update(feedback)
    .set({
      status: status as (typeof FEEDBACK_STATUSES)[number],
      resolutionNote,
      resolvedById: status === "resolved" ? user.id : existing.resolvedById,
      resolvedAt: status === "resolved" ? new Date() : existing.resolvedAt,
    })
    .where(eq(feedback.id, id));

  await logAudit({
    userId: user.id,
    action: "feedback.update",
    entity: "feedback",
    entityId: id,
    branchId: existing.branchId,
    details: { status, resolutionNote },
  });
  revalidatePath("/feedback");
}
