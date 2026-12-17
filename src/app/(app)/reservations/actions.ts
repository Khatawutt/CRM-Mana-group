"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { RESERVATION_STATUSES, reservations } from "@/db/schema";
import { requirePermission, type CurrentUser } from "@/lib/session";
import { logAudit } from "@/lib/audit";
import { findByPhone } from "@/lib/customers";
import { isValidThaiMobile, normalizePhone } from "@/lib/format";

export type ReservationState = { error?: string; ok?: string } | null;

const createResSchema = z.object({
  branchId: z.coerce.number().int().positive("กรุณาเลือกสาขา"),
  guestName: z.string().trim().min(1, "กรุณากรอกชื่อผู้จอง").max(100),
  phone: z.string().refine(isValidThaiMobile, "เบอร์โทรไม่ถูกต้อง"),
  partySize: z.coerce.number().int().min(1, "จำนวนคนต้องอย่างน้อย 1").max(200),
  reservedFor: z.string().min(1, "กรุณาระบุวันและเวลาจอง"),
  source: z.string().trim().max(30).default("phone"),
  note: z.string().trim().max(300).nullable(),
});

export async function createReservationAction(_prev: ReservationState, fd: FormData): Promise<ReservationState> {
  let user: CurrentUser;
  try {
    user = await requirePermission("reservations.manage");
  } catch (e) {
    return { error: (e as Error).message };
  }

  const parsed = createResSchema.safeParse({
    branchId: user.branchId ?? fd.get("branchId"),
    guestName: fd.get("guestName"),
    phone: normalizePhone(String(fd.get("phone") ?? "")),
    partySize: fd.get("partySize"),
    reservedFor: fd.get("reservedFor"),
    source: fd.get("source") || "phone",
    note: String(fd.get("note") ?? "").trim() || null,
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const dt = new Date(parsed.data.reservedFor);
  if (Number.isNaN(dt.getTime())) return { error: "รูปแบบวันเวลาไม่ถูกต้อง" };

  const member = await findByPhone(parsed.data.phone);
  const [created] = await db
    .insert(reservations)
    .values({
      customerId: member?.id ?? null,
      branchId: parsed.data.branchId,
      guestName: parsed.data.guestName,
      phone: parsed.data.phone,
      partySize: parsed.data.partySize,
      reservedFor: dt,
      status: "confirmed",
      source: parsed.data.source,
      note: parsed.data.note,
      createdById: user.id,
    })
    .returning({ id: reservations.id });

  await logAudit({
    userId: user.id,
    action: "reservation.create",
    entity: "reservation",
    entityId: created.id,
    branchId: parsed.data.branchId,
    details: { partySize: parsed.data.partySize, customerId: member?.id ?? null },
  });
  revalidatePath("/reservations");
  return {
    ok: `บันทึกการจองเรียบร้อยแล้ว` + (member ? ` · ผูกกับสมาชิก ${member.code}` : " (ลูกค้าทั่วไป)"),
  };
}

export async function updateReservationStatusAction(fd: FormData) {
  const user = await requirePermission("reservations.manage");
  const id = Number(fd.get("id"));
  const status = String(fd.get("status") ?? "");
  if (!id || !(RESERVATION_STATUSES as readonly string[]).includes(status)) return;

  const [existing] = await db.select().from(reservations).where(eq(reservations.id, id));
  if (!existing) return;
  if (user.branchId && existing.branchId !== user.branchId) return;

  await db
    .update(reservations)
    .set({ status: status as (typeof RESERVATION_STATUSES)[number] })
    .where(eq(reservations.id, id));
  await logAudit({
    userId: user.id,
    action: "reservation.status",
    entity: "reservation",
    entityId: id,
    branchId: existing.branchId,
    details: { from: existing.status, to: status },
  });
  revalidatePath("/reservations");
}
