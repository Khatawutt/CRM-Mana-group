"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { membershipTiers } from "@/db/schema";
import { requirePermission } from "@/lib/session";
import { logAudit } from "@/lib/audit";

const schema = z.object({
  id: z.coerce.number().int().positive(),
  minSpendBaht: z.coerce.number().min(0).max(100_000_000),
  bahtPerPoint: z.coerce.number().min(0).max(10_000),
  benefits: z.string().max(500),
});

export async function updateTierAction(_prev: string | null, fd: FormData): Promise<string | null> {
  let user;
  try {
    user = await requirePermission("settings.manage");
  } catch (e) {
    return (e as Error).message;
  }
  const p = schema.safeParse({
    id: fd.get("id"),
    minSpendBaht: fd.get("minSpendBaht"),
    bahtPerPoint: fd.get("bahtPerPoint"),
    benefits: fd.get("benefits") ?? "",
  });
  if (!p.success) return "ข้อมูลไม่ถูกต้อง: " + p.error.issues[0].message;

  const [before] = await db.select().from(membershipTiers).where(eq(membershipTiers.id, p.data.id));
  if (!before) return "ไม่พบระดับสมาชิก";
  const after = {
    minSpendSatang: Math.round(p.data.minSpendBaht * 100),
    satangPerPoint: Math.round(p.data.bahtPerPoint * 100),
    benefits: p.data.benefits.trim() || null,
    approved: false, // any change needs fresh owner approval
    updatedAt: new Date(),
  };
  await db.update(membershipTiers).set(after).where(eq(membershipTiers.id, p.data.id));
  await logAudit({
    userId: user.id, action: "settings.tier.update", entity: "membership_tier", entityId: before.code,
    details: {
      before: { minSpendSatang: before.minSpendSatang, satangPerPoint: before.satangPerPoint, benefits: before.benefits },
      after: { minSpendSatang: after.minSpendSatang, satangPerPoint: after.satangPerPoint, benefits: after.benefits },
    },
  });
  revalidatePath("/membership");
  return "✓ บันทึกแล้ว";
}
