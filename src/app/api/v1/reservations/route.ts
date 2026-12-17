import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { branches, reservations } from "@/db/schema";
import { verifyApiKey } from "@/lib/api-auth";
import { findByPhone } from "@/lib/customers";
import { isValidThaiMobile, normalizePhone } from "@/lib/format";
import { logAudit } from "@/lib/audit";
import { logIntegrationEvent } from "@/lib/integration-events";

const schema = z.object({
  branchCode: z.string().trim().min(1),
  guestName: z.string().trim().min(1).max(100),
  phone: z.string().min(8),
  partySize: z.number().int().min(1).max(200),
  reservedFor: z.string().datetime(),
  source: z.string().trim().max(30).optional(),
  note: z.string().trim().max(300).optional(),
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
  if (!isValidThaiMobile(phone)) {
    return NextResponse.json({ error: "Invalid Thai phone number" }, { status: 400 });
  }

  const [branch] = await db.select().from(branches).where(eq(branches.code, parsed.data.branchCode.toUpperCase()));
  if (!branch) return NextResponse.json({ error: "Unknown branchCode" }, { status: 404 });

  const member = await findByPhone(phone);
  const [created] = await db
    .insert(reservations)
    .values({
      customerId: member?.id ?? null,
      branchId: branch.id,
      guestName: parsed.data.guestName,
      phone,
      partySize: parsed.data.partySize,
      reservedFor: new Date(parsed.data.reservedFor),
      status: "confirmed",
      source: parsed.data.source ?? "api",
      note: parsed.data.note ?? null,
    })
    .returning({ id: reservations.id });

  await logAudit({
    userId: null,
    action: "api.reservation.create",
    entity: "reservation",
    entityId: created.id,
    branchId: branch.id,
    details: { customerId: member?.id ?? null, partySize: parsed.data.partySize },
  });
  await logIntegrationEvent({
    source: "reservation",
    eventType: "reservation.create",
    externalId: String(created.id),
    status: "processed",
    summary: `${parsed.data.guestName} · ${parsed.data.partySize} ท่าน @ ${branch.code}`,
  });

  return NextResponse.json({
    ok: true,
    reservationId: created.id,
    memberMatched: Boolean(member),
    memberCode: member?.code ?? null,
  });
}
