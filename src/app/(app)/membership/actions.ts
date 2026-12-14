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
  pointsPer100: z.coerce.number().min(0).max(100),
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
    pointsPer100: fd.get("pointsPer100"),
    benefits: fd.get("benefits") ?? "",
  });
  if (!p.success) return "ข้อมูลไม่ถูกต้อง: " + p.error.issues[0].message;

  const [before] = await db.select().from(membershipTiers).where(eq(membershipTiers.id, p.data.id));
  if (!before) return "ไม่พบระดับสมาชิก";
  const after = {
    minSpend12mSatang: Math.round(p.data.minSpendBaht * 100),
    pointsPer100BahtX100: Math.round(p.data.pointsPer100 * 100),
    benefits: p.data.benefits.trim() || null,
    approved: false, // any change needs fresh owner approval
    updatedAt: new Date(),
  };
  await db.update(membershipTiers).set(after).where(eq(membershipTiers.id, p.data.id));
  await logAudit({
    userId: user.id, action: "settings.tier.update", entity: "membership_tier", entityId: before.code,
    details: {
      before: { minSpend12mSatang: before.minSpend12mSatang, pointsPer100BahtX100: before.pointsPer100BahtX100, benefits: before.benefits },
      after: { minSpend12mSatang: after.minSpend12mSatang, pointsPer100BahtX100: after.pointsPer100BahtX100, benefits: after.benefits },
    },
  });
  revalidatePath("/membership");
  return "✓ บันทึกแล้ว";
}
