export type LegacyKdsBranchConfig = {
  branchCode: string;
  scriptUrl: string | null;
  sheetUrl: string | null;
  actionToken: string | null;
};

const DEFAULT_RATCH_SCRIPT_URL =
  "https://script.google.com/macros/s/AKfycbwXXEVJVTPfU4jF4Uh4ZMD-Je3wmGibKjgNpbv8CZ-JVAKJMdzHj350H1JzS8FbWzB_/exec";
const DEFAULT_RATCH_SHEET_URL =
  "https://docs.google.com/spreadsheets/d/1cqtqFcxvCM_l6aZpkscfP76ndsg5RyM7Qv92-Qmb_EU/edit?gid=1306309405#gid=1306309405";

export function getLegacyKdsBranchConfig(branchCode: string): LegacyKdsBranchConfig {
  const code = branchCode.trim().toUpperCase();
  if (code === "RATCHAYOTHIN") {
    return {
      branchCode: code,
      scriptUrl: process.env.KDS_LEGACY_SCRIPT_URL_RATCHAYOTHIN?.trim() || DEFAULT_RATCH_SCRIPT_URL,
      sheetUrl: process.env.KDS_SHEET_URL_RATCHAYOTHIN?.trim() || DEFAULT_RATCH_SHEET_URL,
      actionToken:
        process.env.KDS_ACTION_TOKEN_RATCHAYOTHIN?.trim() ||
        process.env.KDS_ACTION_TOKEN?.trim() ||
        null,
    };
  }
  return {
    branchCode: code,
    scriptUrl: process.env[`KDS_LEGACY_SCRIPT_URL_${code}`]?.trim() || null,
    sheetUrl: process.env[`KDS_SHEET_URL_${code}`]?.trim() || null,
    actionToken:
      process.env[`KDS_ACTION_TOKEN_${code}`]?.trim() ||
      process.env.KDS_ACTION_TOKEN?.trim() ||
      null,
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

export type LegacyKdsOrderItem = {
  name: string;
  quantity: number | null;
  rowIndex: number | null;
  status: string;
  cancelReason: string;
};

export type LegacyKdsOrder = {
  orderId: string;
  rowIndex: number | null;
  room: string;
  name: string;
  menu: string;
  price: string;
  status: string;
  payment: string;
  slip: string;
  timestamp: string;
  time: string;
  createdAt: string;
  canCancel: boolean;
  cancelReasonOptions: string[];
  items: LegacyKdsOrderItem[];
};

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
          };
        })
        .filter((it) => it.name.length > 0);

      const ri = o.rowIndex == null || o.rowIndex === "" ? null : Number(o.rowIndex);
      return {
        orderId: String(o.orderId ?? o.OrderID ?? o["Order ID"] ?? "").trim(),
        rowIndex: ri != null && Number.isInteger(ri) && ri >= 2 ? ri : null,
        room: String(o.room ?? o.Room ?? "").trim(),
        name: String(o.name ?? o["ชื่อ"] ?? "").trim(),
        menu: String(o.menu ?? o["Menu Details"] ?? "").trim(),
        price: String(o.price ?? o.Price ?? "").trim(),
        status: String(o.status ?? o.Status ?? "").trim(),
        payment: String(o.payment ?? o.Payment ?? "").trim(),
        slip: isValidSlipUrl(o.slip ?? o.Slip),
        timestamp: String(o.timestamp ?? o.Timestamp ?? "").trim(),
        time: String(o.time ?? o["เวลา"] ?? "").trim(),
        createdAt: String(o.createdAt ?? "").trim(),
        canCancel: o.canCancel === true,
        cancelReasonOptions: Array.isArray(o.cancelReasonOptions)
          ? o.cancelReasonOptions.map((r) => String(r))
          : [],
        items,
      };
    });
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
