import { computeKdsTiming, type KdsTiming } from "./kds-timing";

export type LegacyKdsBranchConfig = {
  branchCode: string;
  scriptUrl: string | null;
  sheetUrl: string | null;
  reservationSheetUrl: string | null;
  actionToken: string | null;
};

const DEFAULT_RATCH_SCRIPT_URL =
  "https://script.google.com/macros/s/AKfycbwXXEVJVTPfU4jF4Uh4ZMD-Je3wmGibKjgNpbv8CZ-JVAKJMdzHj350H1JzS8FbWzB_/exec";
const DEFAULT_RATCH_SHEET_URL =
  "https://docs.google.com/spreadsheets/d/1cqtqFcxvCM_l6aZpkscfP76ndsg5RyM7Qv92-Qmb_EU/edit?gid=1306309405#gid=1306309405";
const DEFAULT_RATCH_RESERVATION_SHEET_URL =
  "https://docs.google.com/spreadsheets/d/1T-gB3TEeho61NTtK35bBNTmsML5DL8dm7s956yqu1n8/edit?gid=0#gid=0";

export const DEFAULT_SUPERVISOR_CANCEL_REASONS = [
  "สลิปไม่ถูกต้อง / ยอดเงินไม่ตรง",
  "โต๊ะเต็ม / ไม่สามารถรับคิวได้",
  "วัตถุดิบ / เมนูหมด",
  "ลูกค้าขอยกเลิกเอง",
  "ไม่สามารถติดต่อลูกค้าได้",
  "เกินกำหนดเวลาชำระเงิน",
  "อื่นๆ",
] as const;

export function getLegacyKdsBranchConfig(
  branchCode: string,
  prodMode = process.env.NEXT_PUBLIC_APP_MODE === "production",
): LegacyKdsBranchConfig {
  const code = branchCode.trim().toUpperCase();
  if (code === "RATCHAYOTHIN") {
    return {
      branchCode: code,
      scriptUrl: process.env.KDS_LEGACY_SCRIPT_URL_RATCHAYOTHIN?.trim() || (prodMode ? DEFAULT_RATCH_SCRIPT_URL : null),
      sheetUrl: process.env.KDS_SHEET_URL_RATCHAYOTHIN?.trim() || (prodMode ? DEFAULT_RATCH_SHEET_URL : null),
      reservationSheetUrl:
        process.env.KDS_RESERVATION_SHEET_URL_RATCHAYOTHIN?.trim() ||
        (prodMode ? DEFAULT_RATCH_RESERVATION_SHEET_URL : null),
      actionToken: process.env.KDS_ACTION_TOKEN_RATCHAYOTHIN?.trim() || null,
    };
  }
  return {
    branchCode: code,
    scriptUrl: process.env[`KDS_LEGACY_SCRIPT_URL_${code}`]?.trim() || null,
    sheetUrl: process.env[`KDS_SHEET_URL_${code}`]?.trim() || null,
    reservationSheetUrl: process.env[`KDS_RESERVATION_SHEET_URL_${code}`]?.trim() || null,
    actionToken: process.env[`KDS_ACTION_TOKEN_${code}`]?.trim() || null,
  };
}

export function bangkokTodayDateKey(now = new Date()): string {
  return new Date(now.getTime() + 7 * 3600_000).toISOString().slice(0, 10);
}

export function bangkokCurrentYearMonth(now = new Date()): { year: number; month: number } {
  const d = new Date(now.getTime() + 7 * 3600_000);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 };
}

export function translateLegacyKdsError(message: string | undefined | null): string {
  const text = String(message || "");
  let m: RegExpMatchArray | null;
  if (/Supervisor authorization failed/i.test(text)) {
    return "รหัสหัวหน้างานไม่ถูกต้อง — กรุณาให้หัวหน้างานกรอกรหัสที่ถูกต้องอีกครั้ง";
  }
  if (/Supervisor name is required/i.test(text)) {
    return "กรุณาระบุชื่อ Supervisor / BOM ที่กด";
  }
  if (/SUPERVISOR_CANCEL_CODE is not configured/i.test(text)) {
    return "ยังไม่ได้ตั้งค่า SUPERVISOR_CANCEL_CODE หรือ KDS_ACTION_TOKEN ใน Apps Script";
  }
  if (/Separate supervisor code is required/i.test(text)) {
    return "ต้องตั้ง SUPERVISOR_CANCEL_CODE ใน Script Properties ของ Apps Script ให้ต่างจาก KDS_ACTION_TOKEN ก่อน จึงจะใช้ปุ่มนี้ได้";
  }
  if (/Hotel intake pause reason is required/i.test(text)) {
    return "กรุณาระบุเหตุผลที่ปิดรับ";
  }
  if (/Cancellation reason is required/i.test(text)) {
    return "กรุณาระบุสาเหตุการยกเลิกก่อนยืนยัน";
  }
  if (/Order status has changed/i.test(text)) {
    return "สถานะคิวถูกอัปเดตแล้วจากเครื่องอื่น — กำลังรีเฟรชข้อมูลล่าสุด";
  }
  if (/KDS authorization failed/i.test(text)) {
    return "รหัสผู้จัดการไม่ถูกต้อง — กรุณากรอกรหัส KDS Action Token ที่ถูกต้องอีกครั้ง";
  }
  if (/KDS_ACTION_TOKEN is not configured/i.test(text)) {
    return "ยังไม่ได้ตั้งค่า KDS_ACTION_TOKEN ใน Script Properties ของ Apps Script";
  }
  if ((m = text.match(/Cannot close sales while (\d+) order/i))) {
    return `ยังมีออเดอร์ค้าง ${m[1]} ออเดอร์ — กด "เสิร์ฟแล้ว" หรือยกเลิกให้ครบก่อนปิดรอบ`;
  }
  if ((m = text.match(/(\d+) completed order\(s\) have no valid price/i))) {
    return `มี ${m[1]} ออเดอร์ที่ยังไม่มีราคา — แก้ราคาใน Sheets ก่อนปิดรอบ`;
  }
  if (/Only today sales can be closed/i.test(text)) {
    return "ปิดรอบได้เฉพาะยอดขายของวันนี้เท่านั้น";
  }
  if (/Only pending menu items can be cancelled/i.test(text)) {
    return "ยกเลิกได้เฉพาะรายการที่ยังไม่เสิร์ฟ";
  }
  if (/Menu item (was not found|no longer belongs)/i.test(text)) {
    return "ไม่พบรายการนี้แล้ว (ข้อมูลใน Sheets เปลี่ยน) — รอรีเฟรชแล้วลองใหม่";
  }
  if (/unknown action/i.test(text)) {
    return "Apps Script ยังเป็นเวอร์ชันเก่า — กรุณา Deploy เวอร์ชันล่าสุดก่อน";
  }
  return text || "ทำรายการไม่สำเร็จ";
}

export function isValidSlipUrl(value: unknown): string {
  if (!value) return "";
  try {
    const u = new URL(String(value));
    if (u.protocol === "https:" && (u.hostname === "drive.google.com" || u.hostname === "docs.google.com")) {
      return u.href;
    }
    return "";
  } catch {
    return "";
  }
}

export function driveSlipPreviewUrl(value: unknown): string {
  const safe = isValidSlipUrl(value);
  if (!safe) return "";
  const m = safe.match(/\/file\/d\/([^/?#]+)/);
  return m ? `https://drive.google.com/file/d/${encodeURIComponent(m[1])}/preview` : "";
}

export type LegacyKdsBookingMeta = {
  branch?: string;
  bookingCode?: string;
  iso?: string;
  dmy?: string;
  slot?: string;
  guests?: number;
  tables?: number;
  zone?: string;
  special?: string;
  preorder?: boolean;
  tableOnly?: boolean;
  foodTotal?: number;
  depositAmount?: number;
  reference?: string;
  minSpend?: number;
  assignedTable?: string;
  kitchenNote?: string;
};

export type LegacyKdsOrderItem = {
  name: string;
  quantity: number | null;
  rowIndex: number | null;
  status: string;
  cancelReason: string;
  station: string;
};

export type LegacyKdsOrder = {
  orderId: string;
  sheetName: string;
  rowIndex: number | null;
  room: string;
  name: string;
  phone: string;
  menu: string;
  price: string;
  status: string;
  payment: string;
  slip: string;
  timestamp: string;
  time: string;
  createdAt: string;
  source: string;
  queueNo: string;
  scheduledFor: string;
  bookingMeta: LegacyKdsBookingMeta | null;
  acceptedAt: string;
  /** แขกโอนและแนบสลิปเข้ามาในช่วงผ่อนผันหลังกดปิดรับ Hotel Order */
  paidBeforePause: boolean;
  canCancel: boolean;
  cancelReasonOptions: string[];
  items: LegacyKdsOrderItem[];
};

export function parseLegacyBookingMeta(raw: unknown): LegacyKdsBookingMeta | null {
  let obj: Record<string, unknown> | null = null;
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    obj = raw as Record<string, unknown>;
  } else if (typeof raw === "string" && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        obj = parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  }
  if (!obj) return null;
  const numOrUndef = (v: unknown): number | undefined => {
    if (v == null || v === "") return undefined;
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
  };
  const strOrUndef = (v: unknown): string | undefined => {
    const s = String(v ?? "").trim();
    return s || undefined;
  };
  return {
    branch: strOrUndef(obj.branch),
    bookingCode: strOrUndef(obj.bookingCode),
    iso: strOrUndef(obj.iso),
    dmy: strOrUndef(obj.dmy),
    slot: strOrUndef(obj.slot),
    guests: numOrUndef(obj.guests),
    tables: numOrUndef(obj.tables),
    zone: strOrUndef(obj.zone),
    special: strOrUndef(obj.special),
    preorder: typeof obj.preorder === "boolean" ? obj.preorder : undefined,
    tableOnly: typeof obj.tableOnly === "boolean" ? obj.tableOnly : undefined,
    foodTotal: numOrUndef(obj.foodTotal),
    depositAmount: numOrUndef(obj.depositAmount),
    reference: strOrUndef(obj.reference),
    minSpend: numOrUndef(obj.minSpend),
    assignedTable: strOrUndef(obj.assignedTable),
    kitchenNote: strOrUndef(obj.kitchenNote),
  };
}

export function isReservationSummaryItemName(name: string): boolean {
  const s = String(name || "").trim();
  return s.startsWith("📅 ") || /^จองโต๊ะล่วงหน้า\s*\(/.test(s);
}

export function dmyOrIsoToIsoDate(value: string | undefined | null): string {
  const s = String(value || "").trim();
  if (!s) return "";
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) {
    let y = Number(m[1]);
    if (y > 2400) y -= 543;
    return `${y}-${String(Number(m[2])).padStart(2, "0")}-${String(Number(m[3])).padStart(2, "0")}`;
  }
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) {
    let y = Number(m[3]);
    if (y > 2400) y -= 543;
    return `${y}-${String(Number(m[2])).padStart(2, "0")}-${String(Number(m[1])).padStart(2, "0")}`;
  }
  return "";
}

export function extractReservationIsoDate(order: LegacyKdsOrder): string {
  const meta = order.bookingMeta;
  const fromMeta = dmyOrIsoToIsoDate(meta?.iso) || dmyOrIsoToIsoDate(meta?.dmy);
  if (fromMeta) return fromMeta;
  const fromSched = dmyOrIsoToIsoDate(order.scheduledFor);
  if (fromSched) return fromSched;
  const schedDate = order.scheduledFor ? new Date(order.scheduledFor) : null;
  if (schedDate && !Number.isNaN(schedDate.getTime())) {
    return bangkokTodayDateKey(schedDate);
  }
  const firstMenu = order.items[0]?.name || order.menu || "";
  const m = firstMenu.match(/วันที่\s+(\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{1,2}-\d{1,2})/);
  if (m) {
    const parsed = dmyOrIsoToIsoDate(m[1]);
    if (parsed) return parsed;
  }
  const created = parseLegacyOrderDate(order);
  return created ? bangkokTodayDateKey(created) : "";
}

export function extractReservationSlot(order: LegacyKdsOrder): string {
  const metaSlot = String(order.bookingMeta?.slot || "").trim();
  const rangeMatch = metaSlot.match(/(\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2})/);
  if (rangeMatch) return rangeMatch[1].replace(/\s*-\s*/, " - ");
  if (metaSlot && !/^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}$/.test(metaSlot)) return metaSlot;
  const schedMatch = String(order.scheduledFor || "").match(/(\d{1,2}:\d{2}(?:\s*-\s*\d{1,2}:\d{2})?)/);
  if (schedMatch && schedMatch[1] !== "00:00") return schedMatch[1];
  return metaSlot || order.time || "-";
}

/**
 * Kitchen timing for a table booking already sent to the kitchen: counted from the guest's
 * slot, not from when the booking was made. Null when the rule does not apply (not a
 * booking, not yet in the kitchen, or no booking date and slot), so callers keep the
 * order-time timer.
 */
export function reservationKitchenTiming(order: LegacyKdsOrder, nowMs: number): KdsTiming | null {
  const status = order.status.trim().toLowerCase();
  if (order.source !== "RESERVATION" || (status !== "preparing" && status !== "ready")) return null;
  const meta = order.bookingMeta;
  const pickupDate = dmyOrIsoToIsoDate(meta?.iso) || dmyOrIsoToIsoDate(meta?.dmy);
  const pickupSlot = String(meta?.slot || "").trim();
  if (!pickupDate || !/^\D*\d{1,2}[:.]\d{2}/.test(pickupSlot)) return null;
  return computeKdsTiming({ requestedAt: order.createdAt, pickupDate, pickupSlot }, nowMs);
}

export function isFutureScheduledOrder(order: LegacyKdsOrder, todayIso = bangkokTodayDateKey()): boolean {
  if (order.status.trim().toLowerCase() !== "scheduled") return false;
  const iso = extractReservationIsoDate(order);
  return Boolean(iso && iso >= todayIso);
}

/** วันนัดของคิวจองที่ยังไม่ถึง หรือ "" ถ้าถึงวันแล้วหรือไม่ใช่คิวจอง ใช้เตือนก่อนกด "มาถึงแล้ว" */
export function earlyArrivalDate(order: LegacyKdsOrder, todayIso = bangkokTodayDateKey()): string {
  if (order.source !== "RESERVATION") return "";
  const iso = extractReservationIsoDate(order);
  return iso > todayIso ? iso : "";
}

export function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return isoDate;
  const utc = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays);
  return new Date(utc).toISOString().slice(0, 10);
}

/** Returns 7 ISO dates (Monday..Sunday) for the week containing anchorIso. */
export function getBangkokWeekDates(anchorIso: string): string[] {
  const m = anchorIso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return [];
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  const dow = d.getUTCDay(); // 0=Sun..6=Sat
  const offsetToMon = dow === 0 ? -6 : 1 - dow;
  const monIso = shiftIsoDate(anchorIso, offsetToMon);
  return Array.from({ length: 7 }, (_, i) => shiftIsoDate(monIso, i));
}

export type MonthCalendarCell = {
  iso: string;
  day: number;
  inMonth: boolean;
};

/** Returns Monday-first calendar cells covering the entire month (35 or 42 cells). */
export function getBangkokMonthCalendarGrid(year: number, month: number): MonthCalendarCell[] {
  const firstIso = `${year}-${String(month).padStart(2, "0")}-01`;
  const firstDate = new Date(Date.UTC(year, month - 1, 1));
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const dow = firstDate.getUTCDay();
  const leadDays = dow === 0 ? 6 : dow - 1;
  const totalCells = Math.ceil((leadDays + lastDay) / 7) * 7;
  const startIso = shiftIsoDate(firstIso, -leadDays);
  const targetPrefix = `${year}-${String(month).padStart(2, "0")}-`;
  return Array.from({ length: totalCells }, (_, i) => {
    const iso = shiftIsoDate(startIso, i);
    return {
      iso,
      day: Number(iso.slice(8, 10)),
      inMonth: iso.startsWith(targetPrefix),
    };
  });
}

export type ReservationScheduleMode = "day" | "week" | "month";

export function filterReservationsByPeriod(
  orders: LegacyKdsOrder[],
  mode: ReservationScheduleMode,
  anchorIso: string,
  includeClosed = false,
): LegacyKdsOrder[] {
  const weekSet = mode === "week" ? new Set(getBangkokWeekDates(anchorIso)) : null;
  const monthPrefix = anchorIso.slice(0, 7);
  return orders
    .filter((o) => {
      if (o.source !== "RESERVATION") return false;
      const st = o.status.trim().toLowerCase();
      if (!includeClosed && (st === "completed" || st === "cancelled")) return false;
      const iso = extractReservationIsoDate(o);
      if (!iso) return false;
      if (mode === "day") return iso === anchorIso;
      if (mode === "week") return Boolean(weekSet?.has(iso));
      return iso.slice(0, 7) === monthPrefix;
    })
    .sort((a, b) => {
      const da = extractReservationIsoDate(a);
      const db = extractReservationIsoDate(b);
      if (da !== db) return da.localeCompare(db);
      return extractReservationSlot(a).localeCompare(extractReservationSlot(b));
    });
}

export type BookingDisplayFields = {
  guestName: string;
  phone: string;
  dateTime: string;
  hasPreorder: boolean;
  preorderLabel: string;
  guests: number | null;
  tables: number | null;
  zone: string;
  assignedTable: string;
  special: string;
  depositAmount: number;
  foodTotal: number;
  minSpend: number;
  reference: string;
};

export function extractBookingDisplayFields(order: LegacyKdsOrder): BookingDisplayFields {
  const meta = order.bookingMeta;
  const rawName = String(order.name || "").trim();
  const phoneInNameMatch = rawName.match(/\s*·\s*โทร\s+(.+)$/);
  const guestName = rawName.split(/\s*·\s*โทร\s+/)[0].trim() || "-";
  const phone = String(order.phone || "").trim() || (phoneInNameMatch ? phoneInNameMatch[1].trim() : "");

  let dateTime = [meta?.dmy || meta?.iso, meta?.slot].filter(Boolean).join(" · ");
  if (!dateTime && order.scheduledFor) {
    dateTime = order.scheduledFor;
  }
  if (!dateTime) {
    const firstMenu = order.items[0]?.name || order.menu || "";
    const m = firstMenu.match(/^📅\s+([^(]+)/);
    if (m) dateTime = m[1].trim();
  }

  const realFoodItems = order.items.filter(
    (it) => it.status.toLowerCase() !== "cancelled" && !isReservationSummaryItemName(it.name),
  );
  const hasPreorder =
    typeof meta?.preorder === "boolean"
      ? meta.preorder
      : realFoodItems.length > 0 && !/ยังไม่สั่งอาหาร|ไม่ได้สั่งอาหารล่วงหน้า/i.test(order.menu || "");

  const foodTotal = meta?.foodTotal ?? (hasPreorder ? parseLegacyAmount(order.price) : 0);
  const depositAmount = meta?.depositAmount ?? 0;
  const minSpend = meta?.minSpend ?? 0;
  const reference = meta?.reference ?? "";

  let preorderLabel: string;
  if (hasPreorder) {
    const parts = [`สั่งอาหารล่วงหน้า${realFoodItems.length > 0 ? ` (${realFoodItems.length} รายการ)` : ""}`];
    if (foodTotal > 0) parts.push(`ยอด ฿${foodTotal.toLocaleString("en-US")}`);
    if (depositAmount > 0) parts.push(`มัดจำ ฿${depositAmount.toLocaleString("en-US")}`);
    preorderLabel = parts.join(" · ");
  } else {
    preorderLabel = `ไม่ได้สั่งอาหารล่วงหน้า (จองโต๊ะอย่างเดียว${minSpend > 0 ? ` · ขั้นต่ำ ฿${minSpend.toLocaleString("en-US")}` : ""})`;
  }

  return {
    guestName,
    phone: phone || "-",
    dateTime: dateTime || "-",
    hasPreorder,
    preorderLabel,
    guests: meta?.guests ?? null,
    tables: meta?.tables ?? null,
    zone: meta?.zone ?? "",
    assignedTable: meta?.assignedTable ?? "",
    special: meta?.special ?? "",
    depositAmount,
    foodTotal,
    minSpend,
    reference,
  };
}

export function normalizeLegacyOrders(rawOrders: unknown): LegacyKdsOrder[] {
  if (!Array.isArray(rawOrders)) return [];
  return rawOrders
    .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object"))
    .map((o) => {
      const rawItems = Array.isArray(o.items) ? o.items : [];
      const items: LegacyKdsOrderItem[] = rawItems
        .filter((it): it is Record<string, unknown> => Boolean(it && typeof it === "object"))
        .map((it) => {
          const qtyRaw = it.quantity ?? it.qty;
          const qtyNum = qtyRaw === "" || qtyRaw == null ? null : Number(qtyRaw);
          const riRaw = it.rowIndex;
          const riNum = riRaw == null || riRaw === "" ? null : Number(riRaw);
          return {
            name: String(it.name ?? it.menu ?? "").trim(),
            quantity: qtyNum != null && Number.isFinite(qtyNum) && qtyNum > 0 ? qtyNum : null,
            rowIndex: riNum != null && Number.isInteger(riNum) && riNum >= 2 ? riNum : null,
            status: String(it.status ?? o.status ?? o.Status ?? "").trim(),
            cancelReason: String(it.cancelReason ?? it["Cancel Reason"] ?? "").trim(),
            station: String(it.station ?? it.Station ?? "").trim().toUpperCase(),
          };
        })
        .filter((it) => it.name.length > 0);

      const ri = o.rowIndex == null || o.rowIndex === "" ? null : Number(o.rowIndex);
      const orderId = String(o.orderId ?? o.OrderID ?? o["Order ID"] ?? "").trim();
      const sheetName = String(o.sheetName ?? "").trim();
      const room = String(o.room ?? o.Room ?? "").trim();
      const bookingMeta = parseLegacyBookingMeta(o.bookingMeta ?? o["Booking Meta"]);
      const rawSource = String(o.source ?? o.Source ?? "").trim().toUpperCase();
      const source: string =
        rawSource && rawSource !== "HOTEL"
          ? rawSource
          : bookingMeta != null && (/^จอง\s+/i.test(room) || /^(?:RT|RSV)-/i.test(orderId) || Boolean(bookingMeta.bookingCode))
            ? "RESERVATION"
            : /^จอง\s+/i.test(room) || /^(?:RT|RSV)-/i.test(orderId)
              ? "RESERVATION"
              : /^cookie\s+/i.test(room) || /^CK-/i.test(orderId)
                ? "COOKIE"
                : "HOTEL";

      return {
        orderId,
        sheetName,
        rowIndex: ri != null && Number.isInteger(ri) && ri >= 2 ? ri : null,
        room,
        name: String(o.name ?? o["ชื่อ"] ?? "").trim(),
        phone: String(o.phone ?? o.Phone ?? "").trim(),
        menu: String(o.menu ?? o["Menu Details"] ?? "").trim(),
        price: String(o.price ?? o.Price ?? "").trim(),
        status: String(o.status ?? o.Status ?? "").trim(),
        payment: String(o.payment ?? o.Payment ?? "").trim(),
        slip: isValidSlipUrl(o.slip ?? o.Slip),
        timestamp: String(o.timestamp ?? o.Timestamp ?? "").trim(),
        time: String(o.time ?? o["เวลา"] ?? "").trim(),
        createdAt: String(o.createdAt ?? "").trim(),
        source,
        queueNo: String(o.queueNo ?? o["Queue No"] ?? "").trim(),
        scheduledFor: String(o.scheduledFor ?? o["Scheduled For"] ?? "").trim(),
        bookingMeta,
        acceptedAt: String(o.acceptedAt ?? o["Accepted At"] ?? "").trim(),
        paidBeforePause: o.paidBeforePause === true,
        canCancel: o.canCancel === true,
        cancelReasonOptions: Array.isArray(o.cancelReasonOptions)
          ? o.cancelReasonOptions.map((r) => String(r))
          : [],
        items,
      };
    });
}

export type ComputedMonthlySalesSummary = {
  year: number;
  month: number;
  totalSales: number;
  completedOrderCount: number;
  cancelledOrderCount: number;
  pendingOrderCount: number;
  ordersWithoutAmount: number;
  paymentTotals: Record<string, number>;
  dailyBreakdown: { day: string; total: number; completed: number }[];
  closed: boolean;
  closedAt: string | null;
  computedFromOrders?: boolean;
};

export function parseLegacyAmount(value: unknown): number {
  if (value == null || value === "") return 0;
  const text = String(value).replace(/,/g, "").replace(/฿/g, "").trim();
  const n = Number(text);
  return Number.isFinite(n) ? n : 0;
}

export function parseLegacyOrderDate(order: Pick<LegacyKdsOrder, "createdAt" | "timestamp" | "time">): Date | null {
  if (order.createdAt) {
    const d = new Date(order.createdAt);
    if (!Number.isNaN(d.getTime())) return d;
  }
  const text = (order.timestamp || order.time || "").trim();
  if (!text) return null;
  const m = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (m) {
    let year = Number(m[3]);
    if (year > 2400) year -= 543;
    const iso = `${year}-${String(Number(m[2])).padStart(2, "0")}-${String(Number(m[1])).padStart(2, "0")}T${String(Number(m[4])).padStart(2, "0")}:${m[5]}:${m[6] || "00"}+07:00`;
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(text);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function computeMonthlySalesFromOrders(
  orders: LegacyKdsOrder[],
  year: number,
  month: number,
  closedAt: string | null = null,
): ComputedMonthlySalesSummary {
  const targetKey = `${year}-${String(month).padStart(2, "0")}`;
  let totalSales = 0;
  let completedOrderCount = 0;
  let cancelledOrderCount = 0;
  let pendingOrderCount = 0;
  let ordersWithoutAmount = 0;
  const paymentTotals: Record<string, number> = {};
  const dailyMap = new Map<string, { total: number; completed: number }>();

  for (const order of orders) {
    const created = parseLegacyOrderDate(order);
    if (!created) continue;
    const bkk = new Date(created.getTime() + 7 * 3600_000);
    const key = `${bkk.getUTCFullYear()}-${String(bkk.getUTCMonth() + 1).padStart(2, "0")}`;
    if (key !== targetKey) continue;

    const status = order.status.trim().toLowerCase();
    const amount = parseLegacyAmount(order.price);
    const day = String(bkk.getUTCDate()).padStart(2, "0");

    if (status === "completed") {
      completedOrderCount += 1;
      totalSales += amount;
      const prev = dailyMap.get(day) ?? { total: 0, completed: 0 };
      prev.total += amount;
      prev.completed += 1;
      dailyMap.set(day, prev);
      const payment = order.payment.trim() || "อื่นๆ";
      paymentTotals[payment] = (paymentTotals[payment] ?? 0) + amount;
      if (!amount || amount <= 0) ordersWithoutAmount += 1;
    } else if (status === "cancelled") {
      cancelledOrderCount += 1;
    } else {
      pendingOrderCount += 1;
    }
  }

  const dailyBreakdown = Array.from(dailyMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, stats]) => ({ day, total: stats.total, completed: stats.completed }));

  return {
    year,
    month,
    totalSales,
    completedOrderCount,
    cancelledOrderCount,
    pendingOrderCount,
    ordersWithoutAmount,
    paymentTotals,
    dailyBreakdown,
    closed: Boolean(closedAt),
    closedAt,
    computedFromOrders: true,
  };
}

export async function fetchAppsScriptJson(
  url: string,
  init?: RequestInit,
  timeoutMs = 15_000,
): Promise<Record<string, unknown>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal, cache: "no-store" });
    const text = await res.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error("Apps Script ไม่ได้ตอบกลับเป็น JSON (ตรวจสิทธิ์ Deploy ต้องเป็น Anyone)");
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("รูปแบบข้อมูลจาก Apps Script ไม่ถูกต้อง");
    }
    return parsed as Record<string, unknown>;
  } finally {
    clearTimeout(timer);
  }
}
