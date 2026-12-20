import type { DepositStatus, KdsQueueStatus, ReservationStatus } from "@/db/schema";

export const DEPOSIT_STATUS_LABEL: Record<DepositStatus, string> = {
  none: "ไม่ต้องมัดจำ",
  pending_verify: "รอตรวจสลิป",
  paid: "มัดจำแล้ว",
};

export const KDS_STATUS_LABEL: Record<KdsQueueStatus, string> = {
  new: "ครัวรอรับ",
  acknowledged: "ครัวรับทราบ",
  preparing: "กำลังปรุง",
  ready: "พร้อมเสิร์ฟ",
  done: "ครัวเสร็จแล้ว",
  cancelled: "คิวครัวยกเลิก",
};

export const SEATING_ZONES_BY_BRANCH: Record<string, readonly string[]> = {
  GARDEN: ["บ้านปิติ (Baan Piti)", "Mana Garden Cafe", "Outdoor Zone"],
  RATCHAYOTHIN: ["ห้องแอร์ (Ratchayothin)", "โซนหน้าร้าน (Ratchayothin)"],
};

export const SEATING_ZONES = [
  "บ้านปิติ (Baan Piti)",
  "Mana Garden Cafe",
  "Outdoor Zone",
  "ห้องแอร์ (Ratchayothin)",
] as const;

export function seatingZonesForBranch(branchCode: string | null | undefined): readonly string[] {
  const code = (branchCode ?? "").trim().toUpperCase();
  return SEATING_ZONES_BY_BRANCH[code] ?? SEATING_ZONES;
}

export const COMMON_TIME_SLOTS = [
  "11:00 - 13:00",
  "13:00 - 15:00",
  "15:00 - 17:00",
  "17:00 - 19:00",
  "19:00 - 21:00",
  "21:00 - 23:00",
] as const;

export const DUPLICATE_WINDOW_MS = 2 * 60 * 60 * 1000; // ±2 hours
export const NO_SHOW_WARNING_THRESHOLD = 2;

export function isDuplicateReservationWindow(existingDate: Date, incomingDate: Date, windowMs = DUPLICATE_WINDOW_MS): boolean {
  return Math.abs(existingDate.getTime() - incomingDate.getTime()) <= windowMs;
}

export function isActiveReservationStatus(status: ReservationStatus): boolean {
  return status === "pending" || status === "confirmed" || status === "seated";
}

export function hasNoShowWarning(noShowCount: number): boolean {
  return noShowCount >= NO_SHOW_WARNING_THRESHOLD;
}

const BKK_OFFSET_MS = 7 * 60 * 60 * 1000;

/**
 * Parses datetime strings from HTML <input type="datetime-local"> (no TZ suffix)
 * as Asia/Bangkok (+07:00) so Vercel UTC servers never shift bookings by 7 hours.
 */
export function parseBangkokDateTime(raw: string): Date | null {
  const s = raw.trim();
  if (!s) return null;
  const hasOffset = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(s);
  const normalized = hasOffset ? s : `${s}+07:00`;
  const d = new Date(normalized);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Returns UTC [start, end) covering a full Bangkok calendar day (offsetDays: 0=today, 1=tomorrow). */
export function bangkokDayRange(offsetDays = 0, now = new Date()): { start: Date; end: Date; dateKey: string } {
  const bkkMs = now.getTime() + BKK_OFFSET_MS;
  const bkk = new Date(bkkMs);
  const startUtcMs = Date.UTC(bkk.getUTCFullYear(), bkk.getUTCMonth(), bkk.getUTCDate() + offsetDays) - BKK_OFFSET_MS;
  const endUtcMs = startUtcMs + 24 * 60 * 60 * 1000;
  const dateKey = new Date(startUtcMs + BKK_OFFSET_MS).toISOString().slice(0, 10);
  return { start: new Date(startUtcMs), end: new Date(endUtcMs), dateKey };
}

export function buildLineReservationMessage(input: {
  type: "confirmed" | "reminder";
  branchName: string;
  guestName: string;
  reservedFor: Date;
  partySize: number;
  seatingZone?: string | null;
  timeSlot?: string | null;
  externalCode?: string | null;
}): string {
  const dateText = input.reservedFor.toLocaleString("th-TH", {
    timeZone: "Asia/Bangkok",
    dateStyle: "medium",
    timeStyle: "short",
  });
  const header = input.type === "reminder"
    ? `⏰ แจ้งเตือนใกล้ถึงเวลานัด — ${input.branchName}`
    : `✅ ยืนยันการจองโต๊ะ — ${input.branchName}`;
  const lines = [
    header,
    `สวัสดีคุณ ${input.guestName}`,
    input.externalCode ? `รหัสจอง: ${input.externalCode}` : null,
    `วันเวลา: ${dateText}${input.timeSlot ? ` (${input.timeSlot})` : ""}`,
    `จำนวน: ${input.partySize} ท่าน`,
    input.seatingZone ? `โซนที่นั่ง: ${input.seatingZone}` : null,
    input.type === "reminder"
      ? "ทางร้านเตรียมโต๊ะไว้รอต้อนรับแล้วครับ หากมีการเปลี่ยนแปลงเวลาสามารถแจ้งผ่านแชทนี้ได้เลย"
      : "ขอบคุณที่จองโต๊ะกับ MANA ครับ หากต้องการแก้ไขหรือแจ้งแพ้อาหารเพิ่มเติมสามารถตอบกลับแชทนี้ได้เลย",
  ].filter(Boolean);
  return lines.join("\n");
}
