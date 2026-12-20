"use server";

import { revalidatePath } from "next/cache";
import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  branches,
  customers,
  DEPOSIT_STATUSES,
  kdsQueueEvents,
  RESERVATION_STATUSES,
  reservations,
} from "@/db/schema";
import { requirePermission, type CurrentUser } from "@/lib/session";
import { logAudit } from "@/lib/audit";
import { findByPhone } from "@/lib/customers";
import { isValidThaiMobile, normalizePhone } from "@/lib/format";
import { getLineBranchConfig, pushLineText, resolveLineBranchSlug } from "@/lib/line";
import {
  buildLineReservationMessage,
  DUPLICATE_WINDOW_MS,
  hasNoShowWarning,
  parseBangkokDateTime,
} from "@/lib/reservations";
import { transitionQueueStatus } from "@/lib/kds-queue";
import { canMutateQueue } from "@/lib/kds-auth";
import { can } from "@/lib/permissions";

export type ReservationState = { error?: string; ok?: string; duplicateDetected?: boolean } | null;

const createResSchema = z.object({
  branchId: z.coerce.number().int().positive("กรุณาเลือกสาขา"),
  guestName: z.string().trim().min(1, "กรุณากรอกชื่อผู้จอง").max(100),
  phone: z.string().refine(isValidThaiMobile, "เบอร์โทรไม่ถูกต้อง"),
  partySize: z.coerce.number().int().min(1, "จำนวนคนต้องอย่างน้อย 1").max(200),
  reservedFor: z.string().min(1, "กรุณาระบุวันและเวลาจอง"),
  timeSlot: z.string().trim().max(40).nullable(),
  seatingZone: z.string().trim().max(80).nullable(),
  tableNo: z.string().trim().max(20).nullable(),
  depositStatus: z.enum(DEPOSIT_STATUSES).default("none"),
  depositAmountBaht: z.coerce.number().min(0).max(1_000_000).default(0),
  source: z.string().trim().max(30).default("phone"),
  note: z.string().trim().max(300).nullable(),
});

async function sendLineForReservation(
  reservationId: number,
  type: "confirmed" | "reminder",
  actorUserId: number,
): Promise<boolean> {
  const [row] = await db
    .select({
      res: reservations,
      branchCode: branches.code,
      branchName: branches.name,
      lineId: customers.lineId,
    })
    .from(reservations)
    .innerJoin(branches, eq(branches.id, reservations.branchId))
    .leftJoin(customers, eq(customers.id, reservations.customerId))
    .where(eq(reservations.id, reservationId))
    .limit(1);

  if (!row || !row.lineId) return false;
  const slug = resolveLineBranchSlug(row.branchCode);
  if (!slug) return false;
  const cfg = getLineBranchConfig(slug);
  if (!cfg.channelAccessToken) return false;

  const text = buildLineReservationMessage({
    type,
    branchName: row.branchName,
    guestName: row.res.guestName,
    reservedFor: row.res.reservedFor,
    partySize: row.res.partySize,
    seatingZone: row.res.seatingZone,
    timeSlot: row.res.timeSlot,
    externalCode: row.res.externalCode,
  });

  const sent = await pushLineText(row.lineId, cfg.channelAccessToken, text);
  if (!sent) return false;

  await db
    .update(reservations)
    .set({ lineNotifiedAt: new Date() })
    .where(eq(reservations.id, reservationId));

  await logAudit({
    userId: actorUserId,
    action: "reservation.line_notify",
    entity: "reservation",
    entityId: reservationId,
    branchId: row.res.branchId,
    details: { type },
  });
  return true;
}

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
    timeSlot: String(fd.get("timeSlot") ?? "").trim() || null,
    seatingZone: String(fd.get("seatingZone") ?? "").trim() || null,
    tableNo: String(fd.get("tableNo") ?? "").trim() || null,
    depositStatus: fd.get("depositStatus") || "none",
    depositAmountBaht: fd.get("depositAmountBaht") || 0,
    source: fd.get("source") || "phone",
    note: String(fd.get("note") ?? "").trim() || null,
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const dt = parseBangkokDateTime(parsed.data.reservedFor);
  if (!dt) return { error: "รูปแบบวันเวลาไม่ถูกต้อง" };

  const allowDuplicate = fd.get("allowDuplicate") === "on";
  if (!allowDuplicate) {
    const windowStart = new Date(dt.getTime() - DUPLICATE_WINDOW_MS);
    const windowEnd = new Date(dt.getTime() + DUPLICATE_WINDOW_MS);
    const [dup] = await db
      .select({ id: reservations.id, guestName: reservations.guestName, reservedFor: reservations.reservedFor })
      .from(reservations)
      .where(
        and(
          eq(reservations.branchId, parsed.data.branchId),
          eq(reservations.phone, parsed.data.phone),
          inArray(reservations.status, ["pending", "confirmed", "seated"]),
          gte(reservations.reservedFor, windowStart),
          lte(reservations.reservedFor, windowEnd),
        ),
      )
      .limit(1);
    if (dup) {
      return {
        duplicateDetected: true,
        error: `พบการจองซ้ำของเบอร์นี้ในเวลาใกล้เคียง (${dup.guestName}) — หากต้องการจองเพิ่มจริง กรุณาติ๊ก "ยืนยันบันทึกซ้ำ" แล้วกดบันทึกอีกครั้ง`,
      };
    }
  }

  const [noShowRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(reservations)
    .where(and(eq(reservations.phone, parsed.data.phone), eq(reservations.status, "no_show")));
  const noShowCount = noShowRow?.count ?? 0;

  const member = await findByPhone(parsed.data.phone);
  const depositAmountSatang = Math.round(parsed.data.depositAmountBaht * 100);
  const [created] = await db
    .insert(reservations)
    .values({
      customerId: member?.id ?? null,
      branchId: parsed.data.branchId,
      guestName: parsed.data.guestName,
      phone: parsed.data.phone,
      partySize: parsed.data.partySize,
      reservedFor: dt,
      timeSlot: parsed.data.timeSlot,
      seatingZone: parsed.data.seatingZone,
      tableNo: parsed.data.tableNo,
      depositStatus: parsed.data.depositStatus,
      depositAmountSatang,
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
    details: {
      partySize: parsed.data.partySize,
      customerId: member?.id ?? null,
      seatingZone: parsed.data.seatingZone,
      depositStatus: parsed.data.depositStatus,
    },
  });

  let lineSent = false;
  if (fd.get("sendLineConfirm") === "on" && member) {
    lineSent = await sendLineForReservation(created.id, "confirmed", user.id);
  }

  revalidatePath("/reservations");
  const parts = [
    "บันทึกการจองเรียบร้อยแล้ว",
    member ? `ผูกสมาชิก ${member.code}` : "ลูกค้าทั่วไป",
    hasNoShowWarning(noShowCount) ? `⚠ ลูกค้ามีประวัติ No-show ${noShowCount} ครั้ง` : null,
    lineSent ? "ส่งยืนยันผ่าน LINE OA แล้ว" : null,
  ].filter(Boolean);
  return { ok: parts.join(" · ") };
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

  // Auto-sync KDS: cancel linked active pre-order ticket when booking is cancelled or no_show
  if (
    (status === "cancelled" || status === "no_show") &&
    existing.externalCode &&
    can(user.role, "kds.transition") &&
    canMutateQueue(user.role, user.branchId, existing.branchId)
  ) {
    const cancelledTickets = await db
      .update(kdsQueueEvents)
      .set({ status: "cancelled", updatedAt: new Date() })
      .where(
        and(
          eq(kdsQueueEvents.branchId, existing.branchId),
          eq(kdsQueueEvents.externalId, existing.externalCode),
          inArray(kdsQueueEvents.status, ["new", "acknowledged", "preparing", "ready"]),
        ),
      )
      .returning({ id: kdsQueueEvents.id });
    if (cancelledTickets.length > 0) {
      await logAudit({
        userId: user.id,
        action: "reservation.kds.sync_cancel",
        entity: "kds_queue_event",
        entityId: cancelledTickets[0].id,
        branchId: existing.branchId,
        details: { reservationId: id, reservationStatus: status, ticketCount: cancelledTickets.length },
      });
    }
  }

  revalidatePath("/reservations");
  revalidatePath("/kds");
}

export async function updateReservationDetailsAction(fd: FormData) {
  const user = await requirePermission("reservations.manage");
  const id = Number(fd.get("id"));
  if (!id) return;

  const [existing] = await db.select().from(reservations).where(eq(reservations.id, id));
  if (!existing) return;
  if (user.branchId && existing.branchId !== user.branchId) return;

  const tableNo = String(fd.get("tableNo") ?? "").trim().slice(0, 20) || null;
  const rawDeposit = String(fd.get("depositStatus") ?? existing.depositStatus);
  const depositStatus = (DEPOSIT_STATUSES as readonly string[]).includes(rawDeposit)
    ? (rawDeposit as (typeof DEPOSIT_STATUSES)[number])
    : existing.depositStatus;

  await db
    .update(reservations)
    .set({ tableNo, depositStatus })
    .where(eq(reservations.id, id));

  await logAudit({
    userId: user.id,
    action: "reservation.details",
    entity: "reservation",
    entityId: id,
    branchId: existing.branchId,
    details: { tableNo, depositStatus },
  });
  revalidatePath("/reservations");
}

export async function notifyKitchenStartAction(fd: FormData) {
  const user = await requirePermission("kds.transition");
  const kdsEventId = Number(fd.get("kdsEventId"));
  const reservationId = Number(fd.get("reservationId"));
  if (!kdsEventId) return;

  const [ticket] = await db.select().from(kdsQueueEvents).where(eq(kdsQueueEvents.id, kdsEventId));
  if (!ticket) return;
  if (!canMutateQueue(user.role, user.branchId, ticket.branchId)) return;

  const next = transitionQueueStatus(ticket.status, "prepare");
  if (!next) return;

  await db
    .update(kdsQueueEvents)
    .set({ status: next, updatedAt: new Date() })
    .where(and(eq(kdsQueueEvents.id, kdsEventId), eq(kdsQueueEvents.status, ticket.status)));

  await logAudit({
    userId: user.id,
    action: "reservation.kds.start_preparing",
    entity: "kds_queue_event",
    entityId: kdsEventId,
    branchId: ticket.branchId,
    details: { reservationId: reservationId || null, from: ticket.status, to: next },
  });

  revalidatePath("/reservations");
  revalidatePath("/kds");
}

export async function sendReservationLineNotificationAction(
  fd: FormData,
): Promise<{ ok?: string; error?: string }> {
  let user: CurrentUser;
  try {
    user = await requirePermission("reservations.manage");
  } catch (e) {
    return { error: (e as Error).message };
  }
  const id = Number(fd.get("id"));
  const type = fd.get("type") === "reminder" ? "reminder" : "confirmed";
  if (!id) return { error: "ไม่พบรหัสการจอง" };

  const [existing] = await db.select().from(reservations).where(eq(reservations.id, id));
  if (!existing) return { error: "ไม่พบรายการจองนี้" };
  if (user.branchId && existing.branchId !== user.branchId) return { error: "ไม่มีสิทธิ์จัดการสาขานี้" };

  const sent = await sendLineForReservation(id, type, user.id);
  revalidatePath("/reservations");
  if (!sent) {
    return { error: "ส่ง LINE ไม่สำเร็จ (สาขายังไม่ได้เชื่อม Token หรือสมาชิกยังไม่ผูก LINE)" };
  }
  return { ok: type === "reminder" ? "ส่งข้อความเตือนก่อนนัดทาง LINE แล้ว" : "ส่งข้อความยืนยันทาง LINE แล้ว" };
}
