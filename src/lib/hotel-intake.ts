// สถานะเปิด/ปิดรับ Hotel Order ค่าจริงเก็บและบังคับใช้ใน Apps Script (OrderSystem.gs) ที่นี่แค่อ่านและแสดงผล

export type HotelIntakeState = {
  open: boolean;
  closedAt: string;
  graceEndsAt: string;
  reason: string;
  by: string;
  reasonOptions: string[];
};

export const DEFAULT_HOTEL_INTAKE_REASONS = [
  "ครัวแน่น / ออเดอร์ล้น",
  "วัตถุดิบ / เมนูหมด",
  "พนักงานไม่พอ",
  "อุปกรณ์ครัวขัดข้อง",
  "อื่นๆ",
] as const;

/** null = Apps Script ที่เชื่อมอยู่ยังเป็นรุ่นที่ไม่มีปุ่มนี้ หน้าจอต้องซ่อนปุ่ม */
export function parseHotelIntake(raw: unknown): HotelIntakeState | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.open !== "boolean") return null;
  const rawReasons = Array.isArray(o.reasonOptions)
    ? o.reasonOptions.map((r) => String(r).trim()).filter(Boolean)
    : [];
  return {
    open: o.open,
    closedAt: String(o.closedAt ?? ""),
    graceEndsAt: String(o.graceEndsAt ?? ""),
    reason: String(o.reason ?? ""),
    by: String(o.by ?? ""),
    reasonOptions: rawReasons.length > 0 ? rawReasons : [...DEFAULT_HOTEL_INTAKE_REASONS],
  };
}

const bangkokDay = (ms: number) => new Date(ms).toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" });
const bangkokTime = (ms: number) =>
  new Date(ms).toLocaleTimeString("en-GB", { timeZone: "Asia/Bangkok", hour: "2-digit", minute: "2-digit" });

/** ข้อความบนแถบแดง: stale = ปิดค้างมาจากวันก่อน (ระบบไม่เปิดให้เอง ต้องมีคนกด) */
export function describeHotelIntakePause(state: HotelIntakeState, nowMs: number): { stale: boolean; detail: string } {
  const closedMs = Date.parse(state.closedAt);
  const graceMs = Date.parse(state.graceEndsAt);
  const parts: string[] = [];
  let stale = false;
  if (Number.isFinite(closedMs)) {
    const day = bangkokDay(closedMs);
    stale = day !== bangkokDay(nowMs);
    const minutes = Math.max(0, Math.floor((nowMs - closedMs) / 60_000));
    const elapsed =
      minutes < 60
        ? `${minutes} นาที`
        : minutes < 1440
          ? `${Math.floor(minutes / 60)} ชม. ${minutes % 60} นาที`
          : `${Math.floor(minutes / 1440)} วัน`;
    const [, month, date] = day.split("-");
    parts.push(`ปิดตั้งแต่ ${stale ? `${date}/${month} ` : ""}${bangkokTime(closedMs)} น. (${elapsed})`);
  }
  if (state.reason) parts.push(`เหตุผล: ${state.reason}`);
  if (state.by) parts.push(`โดย ${state.by}`);
  if (graceMs > nowMs) parts.push(`ยังรับออเดอร์ที่แนบสลิปถึง ${bangkokTime(graceMs)} น.`);
  return { stale, detail: parts.join(" · ") };
}
