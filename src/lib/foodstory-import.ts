import { normalizePhone, isValidThaiMobile } from "./format";

export type ParsedFoodStoryRow = {
  billNo: string;
  netAmountBaht: number;
  occurredAt: Date;
  phone: string | null;
  guests: number | null;
  note: string | null;
};

/** RFC-4180-lite CSV line parser (handles quoted fields and escaped quotes). */
export function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function findColumn(headers: string[], patterns: RegExp[]): number {
  return headers.findIndex((h) => patterns.some((p) => p.test(h)));
}

function parseAmount(raw: string | undefined): number {
  if (!raw) return 0;
  const cleaned = raw.replace(/[฿,\s]/g, "");
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function parseDateValue(raw: string | undefined): Date {
  if (!raw) return new Date();
  const s = raw.trim();
  const direct = new Date(s);
  if (!Number.isNaN(direct.getTime())) return direct;
  // Support DD/MM/YYYY [HH:mm] commonly exported from Thai POS reports (and Buddhist year 25xx).
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2}))?/);
  if (m) {
    let year = Number(m[3]);
    if (year >= 2400) year -= 543;
    const month = Number(m[2]) - 1;
    const day = Number(m[1]);
    const hour = m[4] ? Number(m[4]) : 12;
    const min = m[5] ? Number(m[5]) : 0;
    const dt = new Date(Date.UTC(year, month, day, hour - 7, min));
    if (!Number.isNaN(dt.getTime())) return dt;
  }
  return new Date();
}

/**
 * Parse a FoodStory / Wongnai POS sales CSV export into normalized CRM transactions.
 * Accepts common English & Thai column headers.
 */
export function parseFoodStoryCsv(csvText: string): { rows: ParsedFoodStoryRow[]; skipped: number; error?: string } {
  const cleaned = csvText.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = cleaned.split("\n").filter((l) => l.trim().length > 0);
  if (lines.length < 2) return { rows: [], skipped: 0, error: "ไฟล์ CSV ไม่มีข้อมูลรายการบิล (ต้องมีแถวหัวตารางและข้อมูลอย่างน้อย 1 แถว)" };

  const headers = parseCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
  const billIdx = findColumn(headers, [/bill/, /receipt/, /order\s*(no|id|number)/, /invoice/, /เลขที่บิล/, /เลขที่ใบเสร็จ/, /รหัสบิล/, /เลขออเดอร์/]);
  const amountIdx = findColumn(headers, [/net\s*(sales|total|amount)/, /grand\s*total/, /^total$/, /^amount$/, /ยอดสุทธิ/, /ยอดรวมสุทธิ/, /ยอดขายสุทธิ/, /รวมสุทธิ/, /ยอดเงิน/, /ราคารวม/]);
  const dateIdx = findColumn(headers, [/date/, /time/, /created/, /วันที่/, /เวลา/]);
  const phoneIdx = findColumn(headers, [/phone/, /mobile/, /tel/, /เบอร์/, /โทร/]);
  const guestsIdx = findColumn(headers, [/guest/, /pax/, /cover/, /จำนวนคน/, /จำนวนลูกค้า/, /คน/]);
  const noteIdx = findColumn(headers, [/note/, /remark/, /channel/, /หมายเหตุ/, /ช่องทาง/]);

  if (billIdx === -1 || amountIdx === -1) {
    return {
      rows: [],
      skipped: 0,
      error: "ไม่พบคอลัมน์เลขที่บิลหรือยอดสุทธิ (รองรับเช่น bill_no/เลขที่บิล และ net_amount/ยอดสุทธิ)",
    };
  }

  const rows: ParsedFoodStoryRow[] = [];
  let skipped = 0;

  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    const billNo = (cols[billIdx] ?? "").trim();
    const netAmountBaht = parseAmount(cols[amountIdx]);
    if (!billNo || netAmountBaht <= 0) {
      skipped++;
      continue;
    }
    const rawPhone = phoneIdx >= 0 ? (cols[phoneIdx] ?? "").trim() : "";
    const normalized = rawPhone ? normalizePhone(rawPhone) : "";
    const phone = normalized && isValidThaiMobile(normalized) ? normalized : null;
    const rawGuests = guestsIdx >= 0 ? Number(cols[guestsIdx]) : NaN;
    const guests = Number.isFinite(rawGuests) && rawGuests > 0 ? Math.round(rawGuests) : null;
    const note = noteIdx >= 0 ? (cols[noteIdx] ?? "").trim() || null : null;

    rows.push({
      billNo,
      netAmountBaht,
      occurredAt: dateIdx >= 0 ? parseDateValue(cols[dateIdx]) : new Date(),
      phone,
      guests,
      note,
    });
  }

  return { rows, skipped };
}
