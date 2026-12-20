import { NextResponse } from "next/server";
import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { branches, DEPOSIT_STATUSES, reservations } from "@/db/schema";
import { verifyApiKey } from "@/lib/api-auth";
import { authorizeBranchQueueKey } from "@/lib/kds-auth";
import { findByPhone } from "@/lib/customers";
import { isValidThaiMobile, normalizePhone } from "@/lib/format";
import { logAudit } from "@/lib/audit";
import { logIntegrationEvent } from "@/lib/integration-events";
import { DUPLICATE_WINDOW_MS } from "@/lib/reservations";

const schema = z.object({
  branchCode: z.string().trim().min(1),
  externalCode: z.string().trim().min(1).max(60).optional(),
  guestName: z.string().trim().min(1).max(100),
  phone: z.string().min(8),
  partySize: z.number().int().min(1).max(200),
  reservedFor: z.string().datetime({ offset: true }),
  timeSlot: z.string().trim().max(40).optional(),
  seatingZone: z.string().trim().max(80).optional(),
  tableNo: z.string().trim().max(20).optional(),
  depositStatus: z.enum(DEPOSIT_STATUSES).optional(),
  depositAmountBaht: z.number().min(0).max(1_000_000).optional(),
  status: z.enum(["pending", "confirmed"]).optional(),
  source: z.string().trim().max(30).optional(),
  note: z.string().trim().max(300).optional(),
});

export async function POST(request: Request) {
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

  const branchCode = parsed.data.branchCode.toUpperCase();
  const hasPosKey = verifyApiKey(request.headers.get("x-api-key"));
  if (!hasPosKey) {
    const keyAuth = authorizeBranchQueueKey(request.headers.get("x-integration-key"), branchCode);
    if (keyAuth === "forbidden") {
      return NextResponse.json({ error: "Branch key mismatch" }, { status: 403 });
    }
    if (keyAuth !== "authorized") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
  }

  const phone = normalizePhone(parsed.data.phone);
  if (!isValidThaiMobile(phone)) {
    return NextResponse.json({ error: "Invalid Thai phone number" }, { status: 400 });
  }

  const [branch] = await db.select().from(branches).where(eq(branches.code, branchCode));
  if (!branch) return NextResponse.json({ error: "Unknown branchCode" }, { status: 404 });

  // Idempotent sync by (branchId, externalCode)
  if (parsed.data.externalCode) {
    const [existingByCode] = await db
      .select({ id: reservations.id, status: reservations.status })
      .from(reservations)
      .where(and(eq(reservations.branchId, branch.id), eq(reservations.externalCode, parsed.data.externalCode)))
      .limit(1);
    if (existingByCode) {
      return NextResponse.json({
        ok: true,
        duplicate: true,
        reservationId: existingByCode.id,
        status: existingByCode.status,
      });
    }
  }

  const reservedForDate = new Date(parsed.data.reservedFor);
  const windowStart = new Date(reservedForDate.getTime() - DUPLICATE_WINDOW_MS);
  const windowEnd = new Date(reservedForDate.getTime() + DUPLICATE_WINDOW_MS);

  const [dupHit] = await db
    .select({ id: reservations.id })
    .from(reservations)
    .where(
      and(
        eq(reservations.branchId, branch.id),
        eq(reservations.phone, phone),
        inArray(reservations.status, ["pending", "confirmed", "seated"]),
        gte(reservations.reservedFor, windowStart),
        lte(reservations.reservedFor, windowEnd),
      ),
    )
    .limit(1);

  const [noShowRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(reservations)
    .where(and(eq(reservations.phone, phone), eq(reservations.status, "no_show")));

  const member = await findByPhone(phone);
  const depositAmountSatang = Math.round((parsed.data.depositAmountBaht ?? 0) * 100);
  let created: { id: number };
  try {
    [created] = await db
      .insert(reservations)
      .values({
        customerId: member?.id ?? null,
        branchId: branch.id,
        externalCode: parsed.data.externalCode ?? null,
        guestName: parsed.data.guestName,
        phone,
        partySize: parsed.data.partySize,
        reservedFor: reservedForDate,
        timeSlot: parsed.data.timeSlot ?? null,
        seatingZone: parsed.data.seatingZone ?? null,
        tableNo: parsed.data.tableNo ?? null,
        depositStatus: parsed.data.depositStatus ?? "none",
        depositAmountSatang,
        status: parsed.data.status ?? "confirmed",
        source: parsed.data.source ?? "api",
        note: parsed.data.note ?? null,
      })
      .returning({ id: reservations.id });
  } catch (error) {
    const err = error as { code?: string; cause?: { code?: string } };
    if ((err.code === "23505" || err.cause?.code === "23505") && parsed.data.externalCode) {
      const [existingByCode] = await db
        .select({ id: reservations.id, status: reservations.status })
        .from(reservations)
        .where(and(eq(reservations.branchId, branch.id), eq(reservations.externalCode, parsed.data.externalCode)))
        .limit(1);
      if (existingByCode) {
        return NextResponse.json({
          ok: true,
          duplicate: true,
          reservationId: existingByCode.id,
          status: existingByCode.status,
        });
      }
    }
    throw error;
  }

  await logAudit({
    userId: null,
    action: "api.reservation.create",
    entity: "reservation",
    entityId: created.id,
    branchId: branch.id,
    details: {
      customerId: member?.id ?? null,
      partySize: parsed.data.partySize,
      externalCode: parsed.data.externalCode ?? null,
      duplicatePhoneWarning: Boolean(dupHit),
    },
  });
  await logIntegrationEvent({
    source: "reservation",
    eventType: "reservation.create",
    externalId: parsed.data.externalCode ?? String(created.id),
    status: "processed",
    summary: `${parsed.data.guestName} · ${parsed.data.partySize} ท่าน @ ${branch.code}`,
  });

  return NextResponse.json({
    ok: true,
    duplicate: false,
    reservationId: created.id,
    memberMatched: Boolean(member),
    memberCode: member?.code ?? null,
    noShowCount: noShowRow?.count ?? 0,
    duplicatePhoneWarning: Boolean(dupHit),
  });
}
