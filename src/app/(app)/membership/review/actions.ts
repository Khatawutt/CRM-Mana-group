"use server";

import { revalidatePath } from "next/cache";
import { requirePermission } from "@/lib/session";
import { logAudit } from "@/lib/audit";
import { applyTierChanges } from "@/lib/tier-review";

export type ReviewState = { ok?: string; error?: string } | null;

/** Each checked row posts "customerId:fromTierId:toTierId" (what the reviewer saw). */
export async function applyTierReviewAction(_prev: ReviewState, fd: FormData): Promise<ReviewState> {
  let user;
  try {
    user = await requirePermission("settings.manage");
  } catch (e) {
    return { error: (e as Error).message };
  }
  const items = fd
    .getAll("change")
    .map((v) => String(v).split(":").map(Number))
    .filter((p) => p.length === 3 && p.every((x) => Number.isInteger(x) && x > 0))
    .map(([customerId, fromTierId, toTierId]) => ({ customerId, fromTierId, toTierId }));
  if (items.length === 0) return { error: "ยังไม่ได้เลือกสมาชิก" };
  if (items.length > 2000) return { error: "เลือกได้ครั้งละไม่เกิน 2,000 รายการ" };

  const { applied, skipped } = await applyTierChanges(items);
  for (const a of applied)
    await logAudit({
      userId: user.id, action: "tier.review", entity: "customer", entityId: a.customerId,
      details: { code: a.code, from: a.from, to: a.to, spend2ySatang: a.spendSatang },
    });
  await logAudit({
    userId: user.id, action: "tier.review.batch", entity: "membership",
    details: { requested: items.length, applied: applied.length, skipped },
  });
  revalidatePath("/membership");
  revalidatePath("/membership/review");
  return {
    ok: `ปรับระดับแล้ว ${applied.length} คน` + (skipped ? ` · ข้าม ${skipped} คน เพราะข้อมูลเปลี่ยนไปแล้ว (กรุณาตรวจรายการใหม่)` : ""),
  };
}
