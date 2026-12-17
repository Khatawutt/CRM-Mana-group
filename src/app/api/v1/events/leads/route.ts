import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { branches, EVENT_TYPES, eventLeads } from "@/db/schema";
import { verifyApiKey } from "@/lib/api-auth";
import { findByPhone } from "@/lib/customers";
import { isValidThaiMobile, normalizePhone, toSatang } from "@/lib/format";
import { logAudit } from "@/lib/audit";
import { logIntegrationEvent } from "@/lib/integration-events";

const schema = z.object({
  title: z.string().trim().min(2).max(150),
  contactName: z.string().trim().min(1).max(100),
  phone: z.string().min(8),
  branchCode: z.string().trim().optional(),
  eventType: z.enum(EVENT_TYPES).optional(),
  eventDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  guests: z.number().int().min(1).max(5000).optional(),
  estimatedValueBaht: z.number().min(0).max(50_000_000).optional(),
  note: z.string().trim().max(400).optional(),
});

export async function POST(request: Request) {
  if (!verifyApiKey(request.headers.get("x-api-key"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid payload" }, { status: 400 });
  }
  const phone = normalizePhone(parsed.data.phone);
  if (!isValidThaiMobile(phone)) return NextResponse.json({ error: "Invalid phone" }, { status: 400 });

  let branchId: number | null = null;
  if (parsed.data.branchCode) {
    const [b] = await db.select({ id: branches.id }).from(branches).where(eq(branches.code, parsed.data.branchCode.toUpperCase()));
    branchId = b?.id ?? null;
  }
  const member = await findByPhone(phone);
  const [created] = await db
    .insert(eventLeads)
    .values({
      title: parsed.data.title,
      contactName: parsed.data.contactName,
      phone,
      customerId: member?.id ?? null,
      branchId,
      eventType: parsed.data.eventType ?? "catering",
      eventDate: parsed.data.eventDate ?? null,
      guests: parsed.data.guests ?? null,
      estimatedValueSatang: toSatang(parsed.data.estimatedValueBaht ?? 0),
      note: parsed.data.note ?? null,
    })
    .returning({ id: eventLeads.id });

  await logAudit({
    userId: null,
    action: "api.event_lead.create",
    entity: "event_lead",
    entityId: created.id,
    branchId,
    details: { title: parsed.data.title, customerId: member?.id ?? null },
  });
  await logIntegrationEvent({
    source: "catering",
    eventType: "event_lead.create",
    externalId: String(created.id),
    status: "processed",
    summary: `${parsed.data.title} (${parsed.data.contactName})`,
  });

  return NextResponse.json({ ok: true, eventLeadId: created.id, memberMatched: Boolean(member) });
}
