/**
 * Kitchen timing for unified queue tickets. Client-safe (no Node APIs).
 *
 * Walk-in style tickets (hotel orders) are timed from `requestedAt`.
 * Scheduled tickets (booking pre-orders, cookie pickups) carry `pickupDate`
 * and optionally `pickupSlot`; they are timed from the guest's slot start in
 * Bangkok time, so an order placed today for tomorrow is not "late" today.
 */

export const KDS_WARN_MINUTES = 10;
export const KDS_LATE_MINUTES = 20;
/** Scheduled tickets within this many minutes of their slot are flagged "prep soon". */
export const KDS_PREP_LEAD_MINUTES = 60;

const BANGKOK_OFFSET_MS = 7 * 3600_000;

export type KdsTimingInput = {
  requestedAt: string;
  pickupDate: string | null;
  pickupSlot: string | null;
};

export type KdsTiming =
  | { phase: "scheduled"; dueAtMs: number; minutesUntilDue: number; prepSoon: boolean }
  | { phase: "running"; elapsedMinutes: number; level: "ok" | "warn" | "late" };

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** First "HH:MM" (or "HH.MM") in a slot label such as "11:00 - 13:00"; 00:00 when absent or invalid. */
export function slotStartHm(pickupSlot: string | null | undefined): { hh: number; mm: number } {
  const m = (pickupSlot ?? "").match(/(\d{1,2})[:.](\d{2})/);
  if (!m) return { hh: 0, mm: 0 };
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (hh > 23 || mm > 59) return { hh: 0, mm: 0 };
  return { hh, mm };
}

/** Bangkok wall-clock slot start for a scheduled ticket, or null if it has no valid pickupDate. */
export function scheduledDueAtMs(event: Pick<KdsTimingInput, "pickupDate" | "pickupSlot">): number | null {
  const date = event.pickupDate?.trim() ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const { hh, mm } = slotStartHm(event.pickupSlot);
  const ms = Date.parse(`${date}T${pad2(hh)}:${pad2(mm)}:00+07:00`);
  return Number.isNaN(ms) ? null : ms;
}

function levelFor(elapsedMinutes: number): "ok" | "warn" | "late" {
  if (elapsedMinutes >= KDS_LATE_MINUTES) return "late";
  if (elapsedMinutes >= KDS_WARN_MINUTES) return "warn";
  return "ok";
}

export function computeKdsTiming(event: KdsTimingInput, nowMs: number): KdsTiming {
  const dueAtMs = scheduledDueAtMs(event);
  if (dueAtMs !== null) {
    if (nowMs < dueAtMs) {
      const minutesUntilDue = Math.ceil((dueAtMs - nowMs) / 60_000);
      return { phase: "scheduled", dueAtMs, minutesUntilDue, prepSoon: minutesUntilDue <= KDS_PREP_LEAD_MINUTES };
    }
    const elapsedMinutes = Math.floor((nowMs - dueAtMs) / 60_000);
    return { phase: "running", elapsedMinutes, level: levelFor(elapsedMinutes) };
  }
  const requestedMs = Date.parse(event.requestedAt);
  const elapsedMinutes = Number.isNaN(requestedMs) ? 0 : Math.max(0, Math.floor((nowMs - requestedMs) / 60_000));
  return { phase: "running", elapsedMinutes, level: levelFor(elapsedMinutes) };
}

function bangkokDateKey(ms: number): string {
  return new Date(ms + BANGKOK_OFFSET_MS).toISOString().slice(0, 10);
}

/** Short Thai label for a scheduled ticket's countdown, e.g. "อีก 45 นาที", "อีก 2 ชม. 5 นาที", "พรุ่งนี้ 11:00", "24/12 11:00". */
export function formatScheduledLabel(dueAtMs: number, nowMs: number): string {
  const minutes = Math.max(0, Math.ceil((dueAtMs - nowMs) / 60_000));
  const dueKey = bangkokDateKey(dueAtMs);
  const todayKey = bangkokDateKey(nowMs);
  const due = new Date(dueAtMs + BANGKOK_OFFSET_MS);
  const hm = `${pad2(due.getUTCHours())}:${pad2(due.getUTCMinutes())}`;

  if (dueKey === todayKey) {
    if (minutes < 60) return `อีก ${minutes} นาที`;
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return m === 0 ? `อีก ${h} ชม.` : `อีก ${h} ชม. ${m} นาที`;
  }
  if (dueKey === bangkokDateKey(nowMs + 24 * 3600_000)) return `พรุ่งนี้ ${hm}`;
  return `${pad2(due.getUTCDate())}/${pad2(due.getUTCMonth() + 1)} ${hm}`;
}
