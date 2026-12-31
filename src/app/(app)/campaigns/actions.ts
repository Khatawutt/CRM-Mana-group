"use server";

import { revalidatePath } from "next/cache";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { CAMPAIGN_TYPES, campaigns, coupons, customerConsents, customers } from "@/db/schema";
import { requirePermission, type CurrentUser } from "@/lib/session";
import { logAudit } from "@/lib/audit";
import { listCustomers } from "@/lib/customers";
import { generateCouponCode } from "@/lib/campaigns";
import { LEGACY_YEAR_END_CAMPAIGN, YEAR_END_CAMPAIGN } from "@/lib/year-end-coupon";
import { bangkokToday } from "@/lib/membership";

export type CampaignState = { error?: string; ok?: string } | null;

const createCampaignSchema = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{2,20}$/, "รหัสแคมเปญต้องเป็น A-Z, 0-9 ความยาว 2-20 ตัว"),
  name: z.string().trim().min(2, "กรุณากรอกชื่อแคมเปญ").max(120),
  type: z.enum(CAMPAIGN_TYPES),
  targetSegment: z.preprocess((v) => (typeof v === "string" && v.trim() !== "" ? v.trim() : null), z.string().nullable()),
  discountText: z.string().trim().min(2, "กรุณากรอกสิทธิพิเศษ/ส่วนลด").max(160),
  description: z.preprocess((v) => (typeof v === "string" && v.trim() !== "" ? v.trim() : null), z.string().max(400).nullable()),
  startsAt: z.preprocess(
    (v) => (typeof v === "string" && v.trim() !== "" ? v.trim() : null),
    z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  ),
  endsAt: z.preprocess(
    (v) => (typeof v === "string" && v.trim() !== "" ? v.trim() : null),
    z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  ),
});

export async function createCampaignAction(_prev: CampaignState, fd: FormData): Promise<CampaignState> {
  let user: CurrentUser;
  try {
    user = await requirePermission("campaigns.manage");
  } catch (e) {
    return { error: (e as Error).message };
  }

  const parsed = createCampaignSchema.safeParse({
    code: fd.get("code"),
    name: fd.get("name"),
    type: fd.get("type") || "general",
    targetSegment: fd.get("targetSegment"),
    discountText: fd.get("discountText"),
    description: fd.get("description"),
    startsAt: fd.get("startsAt"),
    endsAt: fd.get("endsAt"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  if ([YEAR_END_CAMPAIGN, LEGACY_YEAR_END_CAMPAIGN].includes(parsed.data.code)) return { error: "รหัสนี้สงวนสำหรับแคมเปญตามยอดบิล" };

  try {
    const [created] = await db
      .insert(campaigns)
      .values({ ...parsed.data, createdById: user.id })
      .returning();
    await logAudit({
      userId: user.id,
      action: "campaign.create",
      entity: "campaign",
      entityId: created.code,
      details: { name: created.name, type: created.type, targetSegment: created.targetSegment },
    });
  } catch (e) {
    const err = e as { code?: string; cause?: { code?: string } };
    if (err?.code === "23505" || err?.cause?.code === "23505") return { error: "รหัสแคมเปญนี้มีอยู่แล้ว" };
    throw e;
  }

  revalidatePath("/campaigns");
  return { ok: `สร้างแคมเปญ ${parsed.data.code} เรียบร้อยแล้ว` };
}

export async function toggleCampaignAction(fd: FormData) {
  const user = await requirePermission("campaigns.manage");
  const id = Number(fd.get("campaignId"));
  const active = fd.get("active") === "true";
  if (!id) return;
  const [current] = await db.select({code:campaigns.code}).from(campaigns).where(eq(campaigns.id,id));
  if (active && current?.code === LEGACY_YEAR_END_CAMPAIGN) return;
  const [updated] = await db.update(campaigns).set({ active }).where(eq(campaigns.id, id)).returning();
  if (updated) {
    await logAudit({
      userId: user.id,
      action: "campaign.toggle",
      entity: "campaign",
      entityId: updated.code,
      details: { active },
    });
  }
  revalidatePath("/campaigns");
}

/** Issue coupons to PDPA-consented customers matching the campaign's segment (or birthday month). */
export async function issueCouponsAction(_prev: CampaignState, fd: FormData): Promise<CampaignState> {
  let user: CurrentUser;
  try {
    user = await requirePermission("campaigns.manage");
  } catch (e) {
    return { error: (e as Error).message };
  }

  const campaignId = Number(fd.get("campaignId"));
  if (!campaignId) return { error: "ไม่พบแคมเปญ" };
  const [campaign] = await db.select().from(campaigns).where(eq(campaigns.id, campaignId));
  if (!campaign) return { error: "ไม่พบแคมเปญ" };
  if (!campaign.active) return { error: "แคมเปญนี้ถูกปิดใช้งานอยู่" };
  if ([YEAR_END_CAMPAIGN, LEGACY_YEAR_END_CAMPAIGN].includes(campaign.code)) return { error: "แคมเปญนี้แจกตามบิลที่เข้าเงื่อนไขเท่านั้น ห้ามแจกทั้งกลุ่ม" };

  // Latest marketing consent per customer (PDPA: only issue marketing campaigns to consented customers).
  const consentRows = await db
    .select({ customerId: customerConsents.customerId, granted: customerConsents.granted })
    .from(customerConsents)
    .where(eq(customerConsents.type, "marketing"))
    .orderBy(desc(customerConsents.createdAt), desc(customerConsents.id));
  const marketingAllowed = new Map<number, boolean>();
  for (const r of consentRows) if (!marketingAllowed.has(r.customerId)) marketingAllowed.set(r.customerId, r.granted);

  const allCustomers = await listCustomers({ limit: 5000 });
  let targets = allCustomers.filter((c) => marketingAllowed.get(c.id) === true);

  if (campaign.targetSegment) {
    targets = targets.filter((c) => c.segment === campaign.targetSegment);
  }
  if (campaign.type === "birthday") {
    const thisMonth = bangkokToday().slice(5, 7); // MM
    const bdays = await db.select({ id: customers.id, birthday: customers.birthday }).from(customers);
    const bdaySet = new Set(bdays.filter((b) => b.birthday?.slice(5, 7) === thisMonth).map((b) => b.id));
    targets = targets.filter((c) => bdaySet.has(c.id));
  }

  if (targets.length === 0) {
    return { error: "ไม่พบลูกค้าที่ตรงเงื่อนไขและยินยอมรับข่าวสารการตลาด (PDPA)" };
  }

  const existing = await db
    .select({ customerId: coupons.customerId })
    .from(coupons)
    .where(eq(coupons.campaignId, campaign.id));
  const alreadyHas = new Set(existing.map((e) => e.customerId));
  const toIssue = targets.filter((c) => !alreadyHas.has(c.id));

  if (toIssue.length === 0) {
    return { ok: `แจกคูปองให้ลูกค้ากลุ่มเป้าหมายครบทุกคนแล้ว (${targets.length} ราย)` };
  }

  await db
    .insert(coupons)
    .values(
      toIssue.map((c) => ({
        campaignId: campaign.id,
        customerId: c.id,
        code: generateCouponCode(campaign.code, c.id),
        status: "active" as const,
        expiresAt: campaign.endsAt,
      })),
    )
    .onConflictDoNothing();

  await logAudit({
    userId: user.id,
    action: "campaign.issue_coupons",
    entity: "campaign",
    entityId: campaign.code,
    details: { issued: toIssue.length, eligible: targets.length },
  });
  revalidatePath("/campaigns");
  revalidatePath("/member/privileges");
  return { ok: `แจกคูปองเพิ่ม ${toIssue.length} ใบแล้ว (กลุ่มเป้าหมายที่ยินยอม PDPA ${targets.length} ราย)` };
}
