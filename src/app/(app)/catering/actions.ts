"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { corporateAccounts, EVENT_LEAD_STATUSES, EVENT_TYPES, eventLeads } from "@/db/schema";
import { requirePermission, type CurrentUser } from "@/lib/session";
import { logAudit } from "@/lib/audit";
import { findByPhone } from "@/lib/customers";
import { isValidThaiMobile, normalizePhone, toSatang } from "@/lib/format";

export type CateringState = { error?: string; ok?: string } | null;

const corpSchema = z.object({
  companyName: z.string().trim().min(2, "กรุณากรอกชื่อบริษัท/องค์กร").max(150),
  contactName: z.string().trim().min(1, "กรุณากรอกชื่อผู้ติดต่อ").max(100),
  phone: z.string().refine(isValidThaiMobile, "เบอร์โทรไม่ถูกต้อง"),
  email: z.preprocess((v) => (typeof v === "string" && v.trim() !== "" ? v.trim() : null), z.string().email("อีเมลไม่ถูกต้อง").nullable()),
  taxId: z.preprocess((v) => (typeof v === "string" && v.trim() !== "" ? v.trim() : null), z.string().max(30).nullable()),
  note: z.preprocess((v) => (typeof v === "string" && v.trim() !== "" ? v.trim() : null), z.string().max(300).nullable()),
});

export async function createCorporateAction(_prev: CateringState, fd: FormData): Promise<CateringState> {
  let user: CurrentUser;
  try {
    user = await requirePermission("catering.manage");
  } catch (e) {
    return { error: (e as Error).message };
  }
  const parsed = corpSchema.safeParse({
    companyName: fd.get("companyName"),
    contactName: fd.get("contactName"),
    phone: normalizePhone(String(fd.get("phone") ?? "")),
    email: fd.get("email"),
    taxId: fd.get("taxId"),
    note: fd.get("note"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const [created] = await db.insert(corporateAccounts).values(parsed.data).returning({ id: corporateAccounts.id });
  await logAudit({
    userId: user.id,
    action: "corporate.create",
    entity: "corporate_account",
    entityId: created.id,
    details: { companyName: parsed.data.companyName },
  });
  revalidatePath("/catering");
  return { ok: `เพิ่มลูกค้าองค์กร ${parsed.data.companyName} แล้ว` };
}

const leadSchema = z.object({
  title: z.string().trim().min(2, "กรุณากรอกชื่องาน").max(150),
  contactName: z.string().trim().min(1, "กรุณากรอกชื่อผู้ติดต่อ").max(100),
  phone: z.string().refine(isValidThaiMobile, "เบอร์โทรไม่ถูกต้อง"),
  corporateAccountId: z.preprocess((v) => (v === "" || v === null ? null : Number(v)), z.number().int().positive().nullable()),
  branchId: z.preprocess((v) => (v === "" || v === null ? null : Number(v)), z.number().int().positive().nullable()),
  eventType: z.enum(EVENT_TYPES),
  eventDate: z.preprocess((v) => (typeof v === "string" && v.trim() !== "" ? v.trim() : null), z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable()),
  guests: z.preprocess((v) => (v === "" || v === null ? null : Number(v)), z.number().int().min(1).max(5000).nullable()),
  estimatedValueBaht: z.coerce.number().min(0).max(50_000_000),
  note: z.preprocess((v) => (typeof v === "string" && v.trim() !== "" ? v.trim() : null), z.string().max(400).nullable()),
});

export async function createEventLeadAction(_prev: CateringState, fd: FormData): Promise<CateringState> {
  let user: CurrentUser;
  try {
    user = await requirePermission("catering.manage");
  } catch (e) {
    return { error: (e as Error).message };
  }
  const parsed = leadSchema.safeParse({
    title: fd.get("title"),
    contactName: fd.get("contactName"),
    phone: normalizePhone(String(fd.get("phone") ?? "")),
    corporateAccountId: fd.get("corporateAccountId"),
    branchId: user.branchId ?? fd.get("branchId"),
    eventType: fd.get("eventType") || "catering",
    eventDate: fd.get("eventDate"),
    guests: fd.get("guests"),
    estimatedValueBaht: fd.get("estimatedValueBaht") || 0,
    note: fd.get("note"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const member = await findByPhone(parsed.data.phone);
  const [created] = await db
    .insert(eventLeads)
    .values({
      title: parsed.data.title,
      contactName: parsed.data.contactName,
      phone: parsed.data.phone,
      corporateAccountId: parsed.data.corporateAccountId,
      customerId: member?.id ?? null,
      branchId: parsed.data.branchId,
      eventType: parsed.data.eventType,
      eventDate: parsed.data.eventDate,
      guests: parsed.data.guests,
      estimatedValueSatang: toSatang(parsed.data.estimatedValueBaht),
      note: parsed.data.note,
      assignedToId: user.id,
    })
    .returning({ id: eventLeads.id });

  await logAudit({
    userId: user.id,
    action: "event_lead.create",
    entity: "event_lead",
    entityId: created.id,
    branchId: parsed.data.branchId,
    details: { title: parsed.data.title, estimatedValueBaht: parsed.data.estimatedValueBaht },
  });
  revalidatePath("/catering");
  revalidatePath("/dashboard");
  return { ok: `บันทึกลีดงานจัดเลี้ยง "${parsed.data.title}" แล้ว` };
}

export async function updateEventLeadStatusAction(fd: FormData) {
  const user = await requirePermission("catering.manage");
  const id = Number(fd.get("id"));
  const status = String(fd.get("status") ?? "");
  if (!id || !(EVENT_LEAD_STATUSES as readonly string[]).includes(status)) return;

  const [existing] = await db.select().from(eventLeads).where(eq(eventLeads.id, id));
  if (!existing) return;

  await db
    .update(eventLeads)
    .set({ status: status as (typeof EVENT_LEAD_STATUSES)[number], updatedAt: new Date() })
    .where(eq(eventLeads.id, id));
  await logAudit({
    userId: user.id,
    action: "event_lead.status",
    entity: "event_lead",
    entityId: id,
    details: { from: existing.status, to: status },
  });
  revalidatePath("/catering");
  revalidatePath("/dashboard");
}
