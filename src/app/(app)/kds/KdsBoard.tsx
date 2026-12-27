"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_SUPERVISOR_CANCEL_REASONS,
  driveSlipPreviewUrl,
  extractBookingDisplayFields,
  earlyArrivalDate,
  extractReservationIsoDate,
  extractReservationSlot,
  filterReservationsByPeriod,
  getBangkokMonthCalendarGrid,
  getBangkokWeekDates,
  isFutureScheduledOrder,
  reservationKitchenTiming,
  isReservationSummaryItemName,
  shiftIsoDate,
  type LegacyKdsOrder,
  type ReservationScheduleMode,
} from "@/lib/kds-legacy";
import { computeKdsTiming, formatScheduledLabel } from "@/lib/kds-timing";
import type { HotelIntakeState } from "@/lib/hotel-intake";
import { HotelIntakeBanner, HotelIntakeButton, HotelIntakeModal } from "./HotelIntake";
import styles from "./kds.module.css";

export type KdsBranchOption = {
  id: number;
  code: string;
  name: string;
};

type KdsItem = {
  name?: string;
  quantity?: number;
  note?: string;
};

type KdsEvent = {
  id: number;
  eventType: "booking" | "hotel_order" | "cookie_order";
  externalId: string | null;
  branchCode: string;
  displayName: string;
  room: string | null;
  partySize: number | null;
  pickupDate: string | null;
  pickupSlot: string | null;
  items: KdsItem[];
  status: "new" | "acknowledged" | "preparing" | "ready" | "done" | "cancelled";
  requestedAt: string;
  acknowledgedAt: string | null;
  doneAt: string | null;
  createdAt: string;
  updatedAt: string;
};

type QueueResponse = {
  branchCode: string;
  items: KdsEvent[];
  nextCursor: string | null;
};

type LegacyOrdersResponse = {
  configured: boolean;
  branchCode: string;
  sheetUrl: string | null;
  reservationSheetUrl: string | null;
  hasServerToken: boolean;
  supervisorCancelReasonOptions?: string[];
  hotelIntake?: HotelIntakeState | null;
  syncResult?: { status?: string; imported?: number; updated?: number; message?: string };
  orders: LegacyKdsOrder[];
  error?: string;
};

type DailySalesSummary = {
  date: string;
  totalSales: number;
  completedOrderCount: number;
  cancelledOrderCount: number;
  pendingOrderCount: number;
  ordersWithoutAmount: number;
  paymentTotals: Record<string, number>;
  closed: boolean;
  closedAt: string | null;
};

type MonthlySalesSummary = {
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
};

type PrintJob =
  | { kind: "unified"; event: KdsEvent }
  | { kind: "legacy"; order: LegacyKdsOrder }
  | { kind: "daily"; summary: DailySalesSummary; branchCode: string }
  | { kind: "monthly"; summary: MonthlySalesSummary; branchCode: string };

const EVENT_TYPE_LABEL: Record<KdsEvent["eventType"], string> = {
  booking: "จองโต๊ะ (Pre-order)",
  cookie_order: "ออเดอร์คุกกี้",
  hotel_order: "In-Room Dining",
};

const STATUS_LABEL: Record<KdsEvent["status"], string> = {
  new: "ใหม่",
  acknowledged: "รับทราบแล้ว",
  preparing: "กำลังเตรียม",
  ready: "พร้อมเสิร์ฟ",
  done: "เสร็จสิ้น",
  cancelled: "ยกเลิก",
};

const THAI_MONTHS = [
  "ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.",
  "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค.",
];

const THAI_WEEKDAYS_MON = ["จ.", "อ.", "พ.", "พฤ.", "ศ.", "ส.", "อา."];

const POLL_INTERVAL_MS = 8_000;
const UNCONFIRMED_ALARM_MINUTES = 5;
const ESCALATION_ALARM_DURATION_MS = 60_000;

function legacyOrderKey(order: LegacyKdsOrder): string {
  return String(order.orderId || order.rowIndex || `${order.room}|${order.timestamp || order.time}`);
}

function defaultReservationTargetStatus(order: LegacyKdsOrder): "Preparing" | "Scheduled" {
  if (order.source !== "RESERVATION") return "Preparing";
  const fields = extractBookingDisplayFields(order);
  if (!fields.hasPreorder) return "Scheduled";
  const m = String(order.scheduledFor || "").match(/^(\d{4}-\d{2}-\d{2})\s+(\d{1,2}):(\d{2})/);
  if (m) {
    const targetMs = new Date(`${m[1]}T${m[2].padStart(2, "0")}:${m[3]}:00+07:00`).getTime();
    if (Number.isFinite(targetMs) && targetMs - Date.now() > 30 * 60_000) return "Scheduled";
  }
  return "Preparing";
}

function bangkokDateKey(date = new Date()): string {
  return new Date(date.getTime() + 7 * 3600_000).toISOString().slice(0, 10);
}

function bangkokYearMonth(date = new Date()): { year: number; month: number } {
  const d = new Date(date.getTime() + 7 * 3600_000);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 };
}

function formatMoney(value: number | string | null | undefined): string {
  const n = Number(String(value ?? 0).replace(/,/g, "")) || 0;
  return n.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

function formatThaiDate(dateKey: string): string {
  const d = new Date(`${dateKey}T12:00:00+07:00`);
  if (Number.isNaN(d.getTime())) return dateKey;
  return d.toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok", day: "numeric", month: "long", year: "numeric" });
}

function formatThaiMonth(year: number, month: number): string {
  const d = new Date(Date.UTC(year, month - 1, 15));
  return d.toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok", month: "long", year: "numeric" });
}

function formatBangkokHm(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const shifted = new Date(d.getTime() + 7 * 3600_000);
  return `${String(shifted.getUTCHours()).padStart(2, "0")}:${String(shifted.getUTCMinutes()).padStart(2, "0")}`;
}

function parseLegacyTime(value: string): Date | null {
  if (!value) return null;
  const text = value.trim();
  const m = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (m) {
    let year = Number(m[3]);
    if (year > 2400) year -= 543;
    const d = new Date(year, Number(m[2]) - 1, Number(m[1]), Number(m[4]), Number(m[5]), Number(m[6] || 0));
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (/^\d{4}-\d{2}-\d{2}T/.test(text)) {
    const d = new Date(text);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

function elapsedMinutesFromDate(d: Date | null, nowMs: number): number | null {
  if (!d) return null;
  return Math.max(0, Math.floor((nowMs - d.getTime()) / 60_000));
}

function splitItemName(name: string): { main: string; english: string; note: string } {
  let main = String(name);
  let note = "";
  let english = "";
  const noteMatch = main.match(/^(.*?)\s*\[([^\]]*)\]\s*$/);
  if (noteMatch) {
    main = noteMatch[1];
    note = noteMatch[2].trim();
  }
  const dashMatch = main.match(/^(.*?[\u0E00-\u0E7F)])\s*-\s*([A-Za-z][\x00-\x7F]*)$/);
  const enMatch = main.match(/^(.*[^\x00-\x7F].*?)\s*\(([\x00-\x7F]+)\)\s*$/);
  if (dashMatch) {
    main = dashMatch[1];
    english = dashMatch[2].trim();
  } else if (enMatch) {
    main = enMatch[1];
    english = enMatch[2].trim();
  }
  return { main: main.trim(), english, note };
}

function splitRoom(value: string): { room: string; guest: string } {
  const text = String(value || "").trim();
  const m = text.match(/^#?\s*([A-Za-z]?\d[\w\-/.]*)\s*\((.+)\)\s*$/);
  if (m) return { room: m[1], guest: m[2].trim() };
  return { room: text || "ไม่ระบุ", guest: "" };
}

function legacyDisplayItems(order: LegacyKdsOrder) {
  if (order.items.length > 0) {
    return order.items.map((it, index) => ({
      index,
      name: it.name,
      quantity: it.quantity,
      rowIndex: it.rowIndex,
      cancelled: it.status.toLowerCase() === "cancelled",
      cancelReason: it.cancelReason,
      cancellable: Boolean(order.orderId && it.rowIndex && it.status.toLowerCase() === "pending"),
    }));
  }
  const menu = String(order.menu || "")
    .trim()
    .replace(/\[[^\]]*\]/g, (note) => note.replace(/\s*\r?\n\s*/g, " ").replace(/\s{2,}/g, " "));
  if (!menu) return [];
  return menu.split(/\r?\n/).flatMap((line, lineIdx) => {
    const matches = Array.from(line.matchAll(/([^,\n]+?\s+(?:\(x\d+\)|x\s?\d+)(?:\s+\[[^\]]*\])?)(?=,\s+|$)/g));
    const entries = matches.length ? matches.map((m) => m[1].trim()) : [line.trim()];
    return entries
      .map((entry, idx) => {
        const match = entry.match(/^(.*?)\s+(?:\(x(\d+)\)|x\s?(\d+))(?:\s+\[([^\]]*)\])?$/);
        const name = match ? match[1] + (match[4] ? ` [${match[4]}]` : "") : entry;
        const quantity = match ? Number(match[2] || match[3]) : null;
        return {
          index: lineIdx * 100 + idx,
          name,
          quantity,
          rowIndex: null,
          cancelled: false,
          cancelReason: "",
          cancellable: false,
        };
      })
      .filter((it) => it.name);
  });
}

export function KdsBoard({
  branches,
  initialBranchCode,
  canTransition,
  canManage,
  canViewReports,
}: {
  branches: KdsBranchOption[];
  initialBranchCode: string;
  canTransition: boolean;
  canManage: boolean;
  canViewReports: boolean;
}) {
  const [branchCode, setBranchCode] = useState(initialBranchCode);
  const [events, setEvents] = useState<KdsEvent[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [legacyOrders, setLegacyOrders] = useState<LegacyKdsOrder[]>([]);
  const [legacyConfigured, setLegacyConfigured] = useState(false);
  const [sheetUrl, setSheetUrl] = useState<string | null>(null);
  const [reservationSheetUrl, setReservationSheetUrl] = useState<string | null>(null);
  const [hasServerToken, setHasServerToken] = useState(false);
  const [supervisorReasons, setSupervisorReasons] = useState<string[]>([...DEFAULT_SUPERVISOR_CANCEL_REASONS]);
  const [typeFilter, setTypeFilter] = useState<"all" | "legacy" | KdsEvent["eventType"]>("all");
  const [statusFilter, setStatusFilter] = useState<"active" | "pending" | "scheduled" | "all" | KdsEvent["status"]>("active");
  const [isOffline, setIsOffline] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [syncingRsv, setSyncingRsv] = useState(false);
  const [reservationViewMode, setReservationViewMode] = useState<"cards" | "table">("cards");
  const [scheduleMode, setScheduleMode] = useState<ReservationScheduleMode>("day");
  const [scheduleAnchorIso, setScheduleAnchorIso] = useState(() => bangkokDateKey());
  const [scheduleIncludeClosed, setScheduleIncludeClosed] = useState(false);
  const [printJob, setPrintJob] = useState<PrintJob | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Confirmation modal (หน้าต่างยืนยันรับคิว) + 5-min escalation alarm
  const [incomingOpen, setIncomingOpen] = useState(false);
  const [incomingActiveKey, setIncomingActiveKey] = useState<string>("");
  const [incomingTargetMode, setIncomingTargetMode] = useState<"Preparing" | "Scheduled">("Preparing");
  const [incomingTable, setIncomingTable] = useState("");
  const [incomingNote, setIncomingNote] = useState("");
  const [incomingBusy, setIncomingBusy] = useState(false);
  const [incomingError, setIncomingError] = useState<string | null>(null);
  const [alarmActive, setAlarmActive] = useState(false);
  const [alarmLeftSec, setAlarmLeftSec] = useState(0);

  // Supervisor cancel modal (ยกเลิกโดยหัวหน้างานรับทราบ)
  const [supCancelOrder, setSupCancelOrder] = useState<LegacyKdsOrder | null>(null);
  const [supReason, setSupReason] = useState("");
  const [supReasonDetail, setSupReasonDetail] = useState("");
  const [supName, setSupName] = useState("");
  const [supAck, setSupAck] = useState(false);
  const [supCode, setSupCode] = useState("");
  const [supBusy, setSupBusy] = useState(false);
  const [supError, setSupError] = useState<string | null>(null);

  // เปิด/ปิดรับ Hotel Order: intakeModal = null ปิดอยู่, true กำลังจะเปิดรับ, false กำลังจะปิดรับ
  const [hotelIntake, setHotelIntake] = useState<HotelIntakeState | null>(null);
  const [intakeModal, setIntakeModal] = useState<boolean | null>(null);

  // Sales closing modals
  const [dailyOpen, setDailyOpen] = useState(false);
  const [dailyDate, setDailyDate] = useState(() => bangkokDateKey());
  const [dailySummary, setDailySummary] = useState<DailySalesSummary | null>(null);
  const [dailyLoading, setDailyLoading] = useState(false);
  const [dailyBusy, setDailyBusy] = useState(false);
  const [dailyError, setDailyError] = useState<string | null>(null);

  const curYm = useMemo(() => bangkokYearMonth(), []);
  const [monthlyOpen, setMonthlyOpen] = useState(false);
  const [monthlyYear, setMonthlyYear] = useState(curYm.year);
  const [monthlyMonth, setMonthlyMonth] = useState(curYm.month);
  const [monthlySummary, setMonthlySummary] = useState<MonthlySalesSummary | null>(null);
  const [monthlyLoading, setMonthlyLoading] = useState(false);
  const [monthlyBusy, setMonthlyBusy] = useState(false);
  const [monthlyError, setMonthlyError] = useState<string | null>(null);

  const csrfRef = useRef<{ token: string; expiresAt: number } | null>(null);
  const seenKeysRef = useRef<Set<string>>(new Set());
  const audioCtxRef = useRef<AudioContext | null>(null);
  const dismissedKeysRef = useRef<Set<string>>(new Set());
  const alarmTriggeredKeysRef = useRef<Set<string>>(new Set());
  const alarmEndsAtRef = useRef<number>(0);
  const alarmPulseRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const alarmTickRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const alarmStopRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const legacyOrdersRef = useRef<LegacyKdsOrder[]>([]);
  const incomingOpenRef = useRef(false);
  const supCancelOpenRef = useRef(false);
  const intakeModalOpenRef = useRef(false);
  const intakeBusyRef = useRef(false);
  // เพิ่มทุกครั้งที่กดสำเร็จหรือเปลี่ยนสาขา คำตอบ poll ที่ถามไว้ก่อนหน้าจะไม่มาทับสถานะใหม่
  const intakeRevisionRef = useRef(0);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMessage(null), 3500);
  }, []);

  const ensureAudioCtx = useCallback(() => {
    const Ctx =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;
    if (!audioCtxRef.current) audioCtxRef.current = new Ctx();
    if (audioCtxRef.current.state === "suspended") void audioCtxRef.current.resume();
    return audioCtxRef.current;
  }, []);

  const playChime = useCallback(() => {
    try {
      const ctx = ensureAudioCtx();
      if (!ctx) return;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(587.33, ctx.currentTime);
      osc.frequency.setValueAtTime(880, ctx.currentTime + 0.14);
      gain.gain.setValueAtTime(0.35, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.65);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.65);
    } catch {
      // Best effort audio
    }
  }, [ensureAudioCtx]);

  // เสียงแจ้งเตือนฉุกเฉินความดังสูงสุด (Gain = 1.0 + Compressor) ต่อเนื่อง 1 นาที เมื่อรายการรอยืนยันเกิน 5 นาที
  const playUrgentAlarmBurst = useCallback(() => {
    try {
      const ctx = ensureAudioCtx();
      if (!ctx) return;
      const now = ctx.currentTime;
      let dest: AudioNode = ctx.destination;
      if (typeof ctx.createDynamicsCompressor === "function") {
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.setValueAtTime(-6, now);
        comp.ratio.setValueAtTime(12, now);
        comp.connect(ctx.destination);
        dest = comp;
      }
      const master = ctx.createGain();
      master.gain.setValueAtTime(1.0, now);
      master.connect(dest);

      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      osc1.type = "square";
      osc2.type = "sawtooth";
      osc1.frequency.setValueAtTime(980, now);
      osc1.frequency.setValueAtTime(1480, now + 0.18);
      osc1.frequency.setValueAtTime(980, now + 0.36);
      osc1.frequency.setValueAtTime(1760, now + 0.54);

      osc2.frequency.setValueAtTime(490, now);
      osc2.frequency.setValueAtTime(740, now + 0.18);
      osc2.frequency.setValueAtTime(490, now + 0.36);
      osc2.frequency.setValueAtTime(880, now + 0.54);

      const g1 = ctx.createGain();
      const g2 = ctx.createGain();
      g1.gain.setValueAtTime(1.0, now);
      g1.gain.exponentialRampToValueAtTime(0.01, now + 0.72);
      g2.gain.setValueAtTime(0.85, now);
      g2.gain.exponentialRampToValueAtTime(0.01, now + 0.72);

      osc1.connect(g1);
      g1.connect(master);
      osc2.connect(g2);
      g2.connect(master);

      osc1.start(now);
      osc2.start(now);
      osc1.stop(now + 0.73);
      osc2.stop(now + 0.73);
    } catch {
      // Best effort audio
    }
  }, [ensureAudioCtx]);

  const stopEscalationAlarm = useCallback(() => {
    alarmEndsAtRef.current = 0;
    if (alarmPulseRef.current) clearInterval(alarmPulseRef.current);
    if (alarmTickRef.current) clearInterval(alarmTickRef.current);
    if (alarmStopRef.current) clearTimeout(alarmStopRef.current);
    alarmPulseRef.current = null;
    alarmTickRef.current = null;
    alarmStopRef.current = null;
    setAlarmActive(false);
    setAlarmLeftSec(0);
  }, []);

  const startEscalationAlarm = useCallback(
    (keys: string[]) => {
      for (const k of keys) alarmTriggeredKeysRef.current.add(k);
      stopEscalationAlarm();
      const endsAt = Date.now() + ESCALATION_ALARM_DURATION_MS;
      alarmEndsAtRef.current = endsAt;
      setAlarmActive(true);
      setAlarmLeftSec(Math.ceil(ESCALATION_ALARM_DURATION_MS / 1000));
      playUrgentAlarmBurst();
      alarmPulseRef.current = setInterval(() => {
        if (Date.now() >= alarmEndsAtRef.current) {
          stopEscalationAlarm();
          return;
        }
        playUrgentAlarmBurst();
      }, 800);
      alarmTickRef.current = setInterval(() => {
        const left = Math.max(0, Math.ceil((alarmEndsAtRef.current - Date.now()) / 1000));
        setAlarmLeftSec(left);
        if (left <= 0) stopEscalationAlarm();
      }, 1000);
      alarmStopRef.current = setTimeout(() => stopEscalationAlarm(), ESCALATION_ALARM_DURATION_MS);
    },
    [playUrgentAlarmBurst, stopEscalationAlarm],
  );

  const openIncomingForOrder = useCallback((order: LegacyKdsOrder) => {
    const k = legacyOrderKey(order);
    dismissedKeysRef.current.delete(k);
    setIncomingActiveKey(k);
    setIncomingTargetMode(defaultReservationTargetStatus(order));
    setIncomingTable(order.bookingMeta?.assignedTable || "");
    setIncomingNote(order.bookingMeta?.kitchenNote || "");
    setIncomingError(null);
    setIncomingOpen(true);
    incomingOpenRef.current = true;
  }, []);

  const evaluateUnconfirmedOrders = useCallback(
    (orders: LegacyKdsOrder[], nowTimestamp: number) => {
      const unconfirmed = orders.filter((o) => o.status.trim().toLowerCase() === "pending");
      const activeKeys = new Set(unconfirmed.map(legacyOrderKey));
      for (const k of Array.from(alarmTriggeredKeysRef.current)) {
        if (!activeKeys.has(k)) alarmTriggeredKeysRef.current.delete(k);
      }

      if (unconfirmed.length === 0) {
        dismissedKeysRef.current.clear();
        if (incomingOpenRef.current) {
          setIncomingOpen(false);
          incomingOpenRef.current = false;
        }
        if (alarmEndsAtRef.current > 0) stopEscalationAlarm();
        return;
      }

      const overdue = unconfirmed
        .map((order) => {
          const placed = parseLegacyTime(order.createdAt || order.timestamp || order.time);
          const ageMs = placed ? nowTimestamp - placed.getTime() : 0;
          return { order, key: legacyOrderKey(order), ageMs };
        })
        .filter((x) => x.ageMs >= UNCONFIRMED_ALARM_MINUTES * 60_000)
        .sort((a, b) => b.ageMs - a.ageMs);

      if (overdue.length === 0) {
        if (alarmEndsAtRef.current > 0) stopEscalationAlarm();
      } else {
        const newlyOverdue = overdue.filter((x) => !alarmTriggeredKeysRef.current.has(x.key));
        if (newlyOverdue.length > 0) {
          openIncomingForOrder(newlyOverdue[0].order);
          startEscalationAlarm(newlyOverdue.map((x) => x.key));
          return;
        }
      }

      const newlyUnconfirmed = unconfirmed.filter((o) => !dismissedKeysRef.current.has(legacyOrderKey(o)));
      if (newlyUnconfirmed.length > 0 && !incomingOpenRef.current && !supCancelOpenRef.current && !intakeModalOpenRef.current) {
        openIncomingForOrder(newlyUnconfirmed[0]);
      }
    },
    [openIncomingForOrder, startEscalationAlarm, stopEscalationAlarm],
  );

  const ensureCsrfToken = useCallback(async (force = false): Promise<string> => {
    const cached = csrfRef.current;
    if (!force && cached && cached.expiresAt - Date.now() > 60_000) return cached.token;
    const res = await fetch("/api/kds/csrf", { cache: "no-store" });
    if (!res.ok) throw new Error("ไม่สามารถขอโทเค็นความปลอดภัยได้");
    const data = (await res.json()) as { token: string; expiresAt: string };
    csrfRef.current = { token: data.token, expiresAt: Date.parse(data.expiresAt) };
    return data.token;
  }, []);

  const promptActionTokenIfNeeded = useCallback((): string | undefined => {
    if (hasServerToken) return undefined;
    const key = `kds_action_token_${branchCode}`;
    let stored = "";
    try {
      stored = sessionStorage.getItem(key) || "";
    } catch {
      // ignore
    }
    if (stored) return stored;
    const entered = window
      .prompt("กรอกรหัสผู้จัดการ (KDS Action Token) สำหรับสาขานี้\n(ระบบจะจำไว้เฉพาะเซสชันนี้)")
      ?.trim();
    if (!entered) return "";
    try {
      sessionStorage.setItem(key, entered);
    } catch {
      // ignore
    }
    return entered;
  }, [branchCode, hasServerToken]);

  const clearSessionActionToken = useCallback(() => {
    try {
      sessionStorage.removeItem(`kds_action_token_${branchCode}`);
    } catch {
      // ignore
    }
  }, [branchCode]);

  const fetchAllQueues = useCallback(
    async (cursor?: string, syncReservations = false) => {
      const queueParams = new URLSearchParams({ branchCode, limit: "50" });
      if (cursor) queueParams.set("cursor", cursor);
      const legacyParams = new URLSearchParams({ branchCode });
      if (syncReservations) legacyParams.set("sync", "1");
      const intakeRevision = intakeRevisionRef.current;

      try {
        const [queueRes, legacyRes] = await Promise.all([
          fetch(`/api/kds/queue?${queueParams.toString()}`, { cache: "no-store" }),
          cursor ? Promise.resolve(null) : fetch(`/api/kds/legacy/orders?${legacyParams.toString()}`, { cache: "no-store" }),
        ]);

        let anyError: string | null = null;
        let newUnified: KdsEvent[] = [];
        let newLegacy: LegacyKdsOrder[] = [];

        if (queueRes.ok) {
          const data = (await queueRes.json()) as QueueResponse;
          newUnified = data.items;
          setNextCursor(data.nextCursor);
          if (cursor) {
            setEvents((prev) => {
              const map = new Map(prev.map((i) => [i.id, i]));
              for (const i of data.items) map.set(i.id, i);
              return Array.from(map.values()).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
            });
          } else {
            setEvents(data.items);
          }
        } else {
          const err = (await queueRes.json().catch(() => ({}))) as { error?: string };
          anyError = err.error || `โหลดคิว CRM ไม่สำเร็จ (HTTP ${queueRes.status})`;
        }

        if (legacyRes) {
          const legacyData = (await legacyRes.json().catch(() => ({}))) as Partial<LegacyOrdersResponse>;
          if (legacyRes.ok) {
            setLegacyConfigured(Boolean(legacyData.configured));
            setSheetUrl(legacyData.sheetUrl ?? null);
            setReservationSheetUrl(legacyData.reservationSheetUrl ?? null);
            setHasServerToken(Boolean(legacyData.hasServerToken));
            if (Array.isArray(legacyData.supervisorCancelReasonOptions) && legacyData.supervisorCancelReasonOptions.length) {
              setSupervisorReasons(legacyData.supervisorCancelReasonOptions);
            }
            if (intakeRevision === intakeRevisionRef.current) setHotelIntake(legacyData.hotelIntake ?? null);
            newLegacy = Array.isArray(legacyData.orders) ? legacyData.orders : [];
            setLegacyOrders(newLegacy);
            legacyOrdersRef.current = newLegacy;
            evaluateUnconfirmedOrders(newLegacy, Date.now());
            if (syncReservations && legacyData.syncResult) {
              const sr = legacyData.syncResult;
              if (sr.status === "success") {
                const imp = Number(sr.imported) || 0;
                const upd = Number(sr.updated) || 0;
                showToast(
                  imp > 0
                    ? `✓ นำเข้าคิวจองใหม่ ${imp} รายการแล้ว`
                    : upd > 0
                      ? `✓ อัปเดตข้อมูลคิวจอง ${upd} รายการแล้ว`
                      : "✓ คิวจองเป็นข้อมูลล่าสุดแล้ว",
                );
              } else if (sr.message) {
                anyError = anyError || sr.message;
              }
            }
          } else if (legacyData.configured) {
            setLegacyConfigured(true);
            anyError = anyError || legacyData.error || "เชื่อมต่อระบบออเดอร์ Sheets เดิมไม่สำเร็จ";
          }
        }

        if (!cursor) {
          const currentKeys = new Set<string>();
          for (const e of newUnified) {
            if (e.status === "new") currentKeys.add(`u:${e.id}`);
          }
          for (const o of newLegacy) {
            const st = o.status.toLowerCase();
            if (st !== "completed" && st !== "cancelled") {
              currentKeys.add(`l:${legacyOrderKey(o)}`);
            }
          }
          const prev = seenKeysRef.current;
          const hasArrival = prev.size > 0 && Array.from(currentKeys).some((k) => !prev.has(k));
          for (const k of currentKeys) prev.add(k);
          if (hasArrival && soundEnabled) playChime();
        }

        setIsOffline(Boolean(anyError));
        setErrorMessage(anyError);
        if (!anyError) setLastSyncedAt(new Date());
      } catch {
        setIsOffline(true);
        setErrorMessage("ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้ กำลังแสดงข้อมูลล่าสุดที่อ่านสำเร็จ");
      }
    },
    [branchCode, evaluateUnconfirmedOrders, playChime, showToast, soundEnabled],
  );

  const openIntakeModal = () => {
    if (!canManage || !hotelIntake || intakeBusyRef.current) return;
    intakeModalOpenRef.current = true;
    setIntakeModal(!hotelIntake.open);
  };

  const closeIntakeModal = () => {
    if (intakeBusyRef.current) return;
    intakeModalOpenRef.current = false;
    setIntakeModal(null);
  };

  const submitHotelIntake = async (input: { open: boolean; reason: string; supervisorCode: string }) => {
    if (intakeBusyRef.current) return null;
    intakeBusyRef.current = true;
    try {
      const csrf = await ensureCsrfToken();
      const res = await fetch("/api/kds/legacy/orders", {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": csrf },
        body: JSON.stringify({ action: "setHotelIntake", branchCode, ...input }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; hotelIntake?: HotelIntakeState | null };
      if (!res.ok) return data.error || "บันทึกไม่สำเร็จ";
      intakeRevisionRef.current += 1;
      setHotelIntake(data.hotelIntake ?? null);
      intakeBusyRef.current = false;
      closeIntakeModal();
      showToast(input.open ? "✓ เปิดรับออเดอร์โรงแรมแล้ว" : "✓ ปิดรับออเดอร์โรงแรมแล้ว");
      return null;
    } catch {
      return "เชื่อมต่อระบบออเดอร์ไม่ได้ กรุณาดูสถานะบนปุ่มอีกครั้งก่อนกดซ้ำ";
    } finally {
      intakeBusyRef.current = false;
    }
  };

  const handleBranchChange = (nextCode: string) => {
    setBranchCode(nextCode);
    setLegacyOrders([]);
    legacyOrdersRef.current = [];
    intakeRevisionRef.current += 1;
    setHotelIntake(null);
    closeIntakeModal();
    setDailySummary(null);
    setMonthlySummary(null);
    setErrorMessage(null);
    setIncomingOpen(false);
    incomingOpenRef.current = false;
    stopEscalationAlarm();
  };

  useEffect(() => {
    seenKeysRef.current = new Set();
    const initial = setTimeout(() => {
      void fetchAllQueues();
    }, 0);
    const poll = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void fetchAllQueues();
    }, POLL_INTERVAL_MS);
    const tick = setInterval(() => {
      const now = Date.now();
      setNowMs(now);
      evaluateUnconfirmedOrders(legacyOrdersRef.current, now);
    }, 5_000);
    return () => {
      clearTimeout(initial);
      clearInterval(poll);
      clearInterval(tick);
      stopEscalationAlarm();
    };
  }, [evaluateUnconfirmedOrders, fetchAllQueues, stopEscalationAlarm]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setDailyOpen(false);
        setMonthlyOpen(false);
        setSupCancelOrder(null);
        supCancelOpenRef.current = false;
        setSupCode("");
        if (!intakeBusyRef.current) {
          intakeModalOpenRef.current = false;
          setIntakeModal(null);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Unified CRM transition
  const handleUnifiedTransition = useCallback(
    async (event: KdsEvent, action: "acknowledge" | "done" | "cancel") => {
      if (!canTransition) return;
      if (action === "cancel" && !window.confirm(`ยืนยันยกเลิกคิวของ "${event.displayName}" หรือไม่?`)) return;
      const key = `u:${event.id}`;
      setBusyKey(key);
      setErrorMessage(null);
      try {
        const token = await ensureCsrfToken();
        const res = await fetch(`/api/kds/queue/${event.id}`, {
          method: "PATCH",
          headers: { "content-type": "application/json", "x-csrf-token": token },
          body: JSON.stringify({ action, expectedStatus: event.status }),
        });
        if (res.status === 409) {
          const body = (await res.json().catch(() => ({}))) as { error?: string; currentStatus?: string };
          if (body.error === "INVALID_TRANSITION") {
            setErrorMessage(`ไม่สามารถเปลี่ยนสถานะคิวนี้ได้ (สถานะปัจจุบัน: ${body.currentStatus ?? event.status})`);
          } else {
            setErrorMessage("สถานะคิวถูกเปลี่ยนโดยเครื่องอื่นแล้ว กำลังซิงก์ข้อมูลล่าสุด...");
          }
          await fetchAllQueues();
          return;
        }
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          setErrorMessage(body.error || `เปลี่ยนสถานะไม่สำเร็จ (HTTP ${res.status})`);
          return;
        }
        const data = (await res.json()) as { event: KdsEvent };
        setEvents((prev) => prev.map((item) => (item.id === event.id ? data.event : item)));
      } catch {
        setErrorMessage("เชื่อมต่อไม่ได้ ยังไม่ได้บันทึกการเปลี่ยนสถานะ กรุณาลองใหม่");
      } finally {
        setBusyKey(null);
      }
    },
    [canTransition, ensureCsrfToken, fetchAllQueues],
  );

  // Legacy Sheets order transition
  const handleLegacyAction = useCallback(
    async (
      order: LegacyKdsOrder,
      payload:
        | { action: "updateStatus"; status: "Scheduled" | "Preparing" | "Ready" | "Completed" | "Cancelled"; reason?: string }
        | { action: "cancelItem"; rowIndex: number },
    ) => {
      if (!canTransition) return;
      const earlyDay =
        payload.action === "updateStatus" && payload.status === "Completed" ? earlyArrivalDate(order) : "";
      if (
        earlyDay &&
        !window.confirm(
          `คิวนี้นัดวันที่ ${earlyDay.split("-").reverse().join("/")} ยังไม่ถึงวันนัด\n\nถ้ากดยืนยัน คิวจะหายจากจอและย้อนกลับบนจอไม่ได้\nลูกค้ามาถึงแล้วจริงหรือไม่?`,
        )
      ) {
        return;
      }
      const actionToken = promptActionTokenIfNeeded();
      if (!hasServerToken && !actionToken) return;

      const key = `l:${legacyOrderKey(order)}`;
      setBusyKey(key);
      setErrorMessage(null);
      try {
        const csrf = await ensureCsrfToken();
        const res = await fetch("/api/kds/legacy/orders", {
          method: "POST",
          headers: { "content-type": "application/json", "x-csrf-token": csrf },
          body: JSON.stringify({
            ...payload,
            branchCode,
            orderId: order.orderId || undefined,
            rowIndex: payload.action === "cancelItem" ? payload.rowIndex : (order.rowIndex ?? undefined),
            ...(actionToken ? { actionToken } : {}),
          }),
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string; authFailed?: boolean };
        if (!res.ok) {
          if (data.authFailed) clearSessionActionToken();
          setErrorMessage(data.error || "อัปเดตออเดอร์ไม่สำเร็จ");
          return;
        }
        await fetchAllQueues();
      } catch {
        setErrorMessage("เชื่อมต่อระบบออเดอร์ไม่ได้ กรุณาลองใหม่");
      } finally {
        setBusyKey(null);
      }
    },
    [branchCode, canTransition, clearSessionActionToken, ensureCsrfToken, fetchAllQueues, hasServerToken, promptActionTokenIfNeeded],
  );

  // ยืนยันรับคิว (acceptOrder) → ออกเลขคิว H-xxx / R-xxx
  const handleAcceptIncoming = useCallback(
    async (order: LegacyKdsOrder) => {
      if (!canTransition || incomingBusy) return;
      const actionToken = promptActionTokenIfNeeded();
      if (!hasServerToken && !actionToken) return;

      setIncomingBusy(true);
      setIncomingError(null);
      try {
        const csrf = await ensureCsrfToken();
        const res = await fetch("/api/kds/legacy/orders", {
          method: "POST",
          headers: { "content-type": "application/json", "x-csrf-token": csrf },
          body: JSON.stringify({
            action: "acceptOrder",
            branchCode,
            orderId: order.orderId || undefined,
            rowIndex: order.rowIndex ?? undefined,
            targetStatus: order.source === "RESERVATION" ? incomingTargetMode : "Preparing",
            assignedTable: incomingTable.trim() || undefined,
            kitchenNote: incomingNote.trim() || undefined,
            ...(actionToken ? { actionToken } : {}),
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          queueNo?: string;
          error?: string;
          authFailed?: boolean;
        };
        if (!res.ok) {
          if (data.authFailed) clearSessionActionToken();
          setIncomingError(data.error || "ยืนยันรับคิวไม่สำเร็จ");
          return;
        }
        dismissedKeysRef.current.delete(legacyOrderKey(order));
        showToast(`✓ ยืนยันรับคิวแล้ว${data.queueNo ? ` · เลขคิว ${data.queueNo}` : ""}`);
        await fetchAllQueues();
      } catch {
        setIncomingError("เชื่อมต่อระบบออเดอร์ไม่ได้ กรุณาลองใหม่");
      } finally {
        setIncomingBusy(false);
      }
    },
    [
      branchCode,
      canTransition,
      clearSessionActionToken,
      ensureCsrfToken,
      fetchAllQueues,
      hasServerToken,
      incomingBusy,
      incomingNote,
      incomingTable,
      incomingTargetMode,
      promptActionTokenIfNeeded,
      showToast,
    ],
  );

  // เปิดหน้าต่างยกเลิกโดยหัวหน้างานรับทราบ (รหัสกรอกใหม่ทุกครั้ง ห้ามจำไว้)
  const openSupervisorCancel = useCallback((order: LegacyKdsOrder) => {
    setSupCancelOrder(order);
    supCancelOpenRef.current = true;
    setSupReason("");
    setSupReasonDetail("");
    setSupName("");
    setSupAck(false);
    setSupCode("");
    setSupError(null);
  }, []);

  const closeSupervisorCancel = useCallback(() => {
    setSupCancelOrder(null);
    supCancelOpenRef.current = false;
    setSupCode("");
    setSupError(null);
  }, []);

  const submitSupervisorCancel = useCallback(async () => {
    if (!supCancelOrder || supBusy) return;
    const picked = supReason.trim();
    const detail = supReasonDetail.trim();
    const supervisorName = supName.trim();
    const supervisorCode = supCode.trim();
    if (!picked) {
      setSupError("กรุณาเลือกสาเหตุการยกเลิก");
      return;
    }
    if (picked === "อื่นๆ" && detail.length < 2) {
      setSupError("กรุณาระบุรายละเอียดสาเหตุเพิ่มเติม");
      return;
    }
    if (supervisorName.length < 2) {
      setSupError("กรุณาระบุชื่อหัวหน้างานที่รับทราบ");
      return;
    }
    if (!supAck) {
      setSupError("กรุณาติ๊กยืนยันว่าหัวหน้างานรับทราบและอนุมัติแล้ว");
      return;
    }
    if (!supervisorCode) {
      setSupError("กรุณากรอกรหัสหัวหน้างาน");
      return;
    }

    const fullReason =
      picked === "อื่นๆ" ? detail : detail ? `${picked}: ${detail}` : picked;

    setSupBusy(true);
    setSupError(null);
    try {
      const csrf = await ensureCsrfToken();
      const res = await fetch("/api/kds/legacy/orders", {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": csrf },
        body: JSON.stringify({
          action: "rejectOrder",
          branchCode,
          orderId: supCancelOrder.orderId || undefined,
          rowIndex: supCancelOrder.rowIndex ?? undefined,
          reason: fullReason,
          supervisorName,
          supervisorAcknowledged: true,
          supervisorCode,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setSupCode("");
        setSupError(data.error || "ยกเลิกรายการไม่สำเร็จ");
        return;
      }
      closeSupervisorCancel();
      showToast("บันทึกการยกเลิกโดยหัวหน้างานเรียบร้อยแล้ว");
      await fetchAllQueues();
    } catch {
      setSupCode("");
      setSupError("เชื่อมต่อระบบออเดอร์ไม่ได้ กรุณาลองใหม่");
    } finally {
      setSupBusy(false);
    }
  }, [
    branchCode,
    closeSupervisorCancel,
    ensureCsrfToken,
    fetchAllQueues,
    showToast,
    supAck,
    supBusy,
    supCancelOrder,
    supCode,
    supName,
    supReason,
    supReasonDetail,
  ]);

  const handleSyncReservations = useCallback(async () => {
    if (syncingRsv) return;
    setSyncingRsv(true);
    try {
      await fetchAllQueues(undefined, true);
    } finally {
      setSyncingRsv(false);
    }
  }, [fetchAllQueues, syncingRsv]);

  // Daily Sales Report
  const loadDailySummary = useCallback(
    async (targetDate: string) => {
      setDailyLoading(true);
      setDailyError(null);
      try {
        const res = await fetch(
          `/api/kds/sales?branchCode=${encodeURIComponent(branchCode)}&type=daily&date=${encodeURIComponent(targetDate)}`,
          { cache: "no-store" },
        );
        const data = (await res.json().catch(() => ({}))) as {
          configured?: boolean;
          hasServerToken?: boolean;
          summary?: DailySalesSummary | null;
          error?: string;
        };
        if (!res.ok) {
          setDailyError(data.error || "โหลดสรุปยอดขายประจำวันไม่สำเร็จ");
          return;
        }
        setHasServerToken(Boolean(data.hasServerToken));
        if (!data.configured) {
          setDailySummary(null);
          setDailyError(`สาขา ${branchCode} ยังไม่ได้เชื่อม Google Sheets ปิดรอบการขาย`);
          return;
        }
        setDailySummary(data.summary ?? null);
      } catch {
        setDailyError("เชื่อมต่อระบบสรุปยอดขายไม่สำเร็จ");
      } finally {
        setDailyLoading(false);
      }
    },
    [branchCode],
  );

  const openDailyModal = () => {
    setDailyOpen(true);
    void loadDailySummary(dailyDate);
  };

  const confirmCloseDaily = async () => {
    if (!canManage || !dailySummary || dailySummary.closed || dailyBusy) return;
    const ok = window.confirm(
      [
        `ยืนยันปิดรอบการขายวันที่ ${formatThaiDate(dailySummary.date)} (${branchCode}) หรือไม่?`,
        "",
        `ยอดขายรวม: ฿${formatMoney(dailySummary.totalSales)}`,
        `ออเดอร์สำเร็จ: ${dailySummary.completedOrderCount}`,
        `ออเดอร์ยกเลิก: ${dailySummary.cancelledOrderCount}`,
        "",
        "⚠️ หลังปิดรอบ ระบบจะไม่รับออเดอร์ใหม่ของวันนี้",
      ].join("\n"),
    );
    if (!ok) return;

    const actionToken = promptActionTokenIfNeeded();
    if (!hasServerToken && !actionToken) return;

    setDailyBusy(true);
    setDailyError(null);
    try {
      const csrf = await ensureCsrfToken();
      const res = await fetch("/api/kds/sales", {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": csrf },
        body: JSON.stringify({
          action: "closeDailySales",
          branchCode,
          date: dailySummary.date,
          ...(actionToken ? { actionToken } : {}),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        summary?: DailySalesSummary;
        error?: string;
        authFailed?: boolean;
      };
      if (!res.ok) {
        if (data.authFailed) clearSessionActionToken();
        setDailyError(data.error || "ปิดรอบการขายไม่สำเร็จ");
        return;
      }
      if (data.summary) setDailySummary(data.summary);
      else await loadDailySummary(dailySummary.date);
    } catch {
      setDailyError("ไม่สามารถเชื่อมต่อเพื่อปิดรอบได้");
    } finally {
      setDailyBusy(false);
    }
  };

  // Monthly Sales Report
  const loadMonthlySummary = useCallback(
    async (year: number, month: number) => {
      setMonthlyLoading(true);
      setMonthlyError(null);
      try {
        const res = await fetch(
          `/api/kds/sales?branchCode=${encodeURIComponent(branchCode)}&type=monthly&year=${year}&month=${month}`,
          { cache: "no-store" },
        );
        const data = (await res.json().catch(() => ({}))) as {
          configured?: boolean;
          hasServerToken?: boolean;
          summary?: MonthlySalesSummary | null;
          error?: string;
        };
        if (!res.ok) {
          setMonthlyError(data.error || "โหลดสรุปยอดขายรายเดือนไม่สำเร็จ");
          return;
        }
        setHasServerToken(Boolean(data.hasServerToken));
        if (!data.configured) {
          setMonthlySummary(null);
          setMonthlyError(`สาขา ${branchCode} ยังไม่ได้เชื่อม Google Sheets ปิดรอบรายเดือน`);
          return;
        }
        setMonthlySummary(data.summary ?? null);
      } catch {
        setMonthlyError("เชื่อมต่อระบบสรุปยอดรายเดือนไม่สำเร็จ");
      } finally {
        setMonthlyLoading(false);
      }
    },
    [branchCode],
  );

  const openMonthlyModal = () => {
    setMonthlyOpen(true);
    void loadMonthlySummary(monthlyYear, monthlyMonth);
  };

  const confirmCloseMonthly = async () => {
    if (!canManage || !monthlySummary || monthlySummary.closed || monthlyBusy) return;
    const ok = window.confirm(
      [
        `ยืนยันปิดรอบรายเดือน ${formatThaiMonth(monthlySummary.year, monthlySummary.month)} (${branchCode}) หรือไม่?`,
        "",
        `ยอดขายรวม: ฿${formatMoney(monthlySummary.totalSales)}`,
        `ออเดอร์สำเร็จ: ${monthlySummary.completedOrderCount}`,
        `ออเดอร์ยกเลิก: ${monthlySummary.cancelledOrderCount}`,
        "",
        "⚠️ เมื่อปิดรอบแล้วจะไม่สามารถเปลี่ยนแปลงข้อมูลเดือนนี้ได้อีก",
      ].join("\n"),
    );
    if (!ok) return;

    const actionToken = promptActionTokenIfNeeded();
    if (!hasServerToken && !actionToken) return;

    setMonthlyBusy(true);
    setMonthlyError(null);
    try {
      const csrf = await ensureCsrfToken();
      const res = await fetch("/api/kds/sales", {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": csrf },
        body: JSON.stringify({
          action: "closeMonthlySales",
          branchCode,
          year: monthlySummary.year,
          month: monthlySummary.month,
          ...(actionToken ? { actionToken } : {}),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        summary?: MonthlySalesSummary;
        error?: string;
        authFailed?: boolean;
      };
      if (!res.ok) {
        if (data.authFailed) clearSessionActionToken();
        setMonthlyError(data.error || "ปิดรอบรายเดือนไม่สำเร็จ");
        return;
      }
      if (data.summary) setMonthlySummary(data.summary);
      else await loadMonthlySummary(monthlySummary.year, monthlyMonth);
    } catch {
      setMonthlyError("ไม่สามารถเชื่อมต่อเพื่อปิดรอบรายเดือนได้");
    } finally {
      setMonthlyBusy(false);
    }
  };

  const triggerManualPrint = useCallback((job: PrintJob) => {
    setPrintJob(job);
    setTimeout(() => {
      window.print();
    }, 60);
  }, []);

  const toggleFullscreen = () => {
    const root = document.documentElement;
    if (!document.fullscreenElement && root.requestFullscreen) {
      void root.requestFullscreen().catch(() => {});
    } else if (document.exitFullscreen) {
      void document.exitFullscreen().catch(() => {});
    }
  };

  const pendingLegacyOrders = useMemo(
    () =>
      legacyOrders.filter((o) => {
        const st = o.status.toLowerCase();
        return st !== "completed" && st !== "cancelled";
      }),
    [legacyOrders],
  );

  const unconfirmedLegacyOrders = useMemo(
    () => pendingLegacyOrders.filter((o) => o.status.trim().toLowerCase() === "pending"),
    [pendingLegacyOrders],
  );

  const reservationSheetCount = useMemo(
    () => pendingLegacyOrders.filter((o) => o.source === "RESERVATION").length,
    [pendingLegacyOrders],
  );

  const hotelSheetCount = useMemo(
    () => pendingLegacyOrders.filter((o) => o.source === "HOTEL").length,
    [pendingLegacyOrders],
  );

  const cookieSheetCount = useMemo(
    () => pendingLegacyOrders.filter((o) => o.source === "COOKIE").length,
    [pendingLegacyOrders],
  );

  const visibleLegacyOrders = useMemo(() => {
    return legacyOrders.filter((o) => {
      const st = o.status.trim().toLowerCase();
      if (typeFilter === "cookie_order" && o.source !== "COOKIE") return false;
      if (typeFilter === "legacy" && o.source !== "HOTEL") return false;
      if (typeFilter === "hotel_order" && o.source !== "HOTEL") return false;
      if (typeFilter === "booking" && o.source !== "RESERVATION") return false;

      if (statusFilter === "active") return st !== "completed" && st !== "cancelled";
      if (statusFilter === "pending" || statusFilter === "new") return st === "pending";
      if (statusFilter === "scheduled") return st === "scheduled";
      if (statusFilter === "acknowledged" || statusFilter === "preparing") return st === "preparing" || st === "ready";
      if (statusFilter === "done") return st === "completed";
      return true;
    });
  }, [legacyOrders, statusFilter, typeFilter]);

  const visibleUnifiedEvents = useMemo(() => {
    if (typeFilter === "legacy") return [];
    return events.filter((event) => {
      if (typeFilter !== "all" && event.eventType !== typeFilter) return false;
      if (statusFilter === "active") return event.status !== "done" && event.status !== "cancelled";
      if (statusFilter === "pending") return event.status === "new";
      if (statusFilter === "scheduled") return false;
      if (statusFilter !== "all") return event.status === statusFilter;
      return true;
    });
  }, [events, statusFilter, typeFilter]);

  const visibleHotelOrders = useMemo(
    () => visibleLegacyOrders.filter((o) => o.source === "HOTEL"),
    [visibleLegacyOrders],
  );

  const visibleReservationOrders = useMemo(
    () => visibleLegacyOrders.filter((o) => o.source === "RESERVATION"),
    [visibleLegacyOrders],
  );

  const visibleOtherChannelOrders = useMemo(
    () => visibleLegacyOrders.filter((o) => o.source !== "HOTEL" && o.source !== "RESERVATION"),
    [visibleLegacyOrders],
  );

  const showHotelLane =
    legacyConfigured && (typeFilter === "all" || typeFilter === "legacy" || typeFilter === "hotel_order");
  const showReservationLane =
    legacyConfigured && (typeFilter === "all" || typeFilter === "booking");
  const showOtherLane =
    visibleOtherChannelOrders.length > 0 || (legacyConfigured && typeFilter === "cookie_order");

  const todayIso = useMemo(() => bangkokDateKey(new Date(nowMs)), [nowMs]);

  const scheduledTableOrders = useMemo(
    () => filterReservationsByPeriod(legacyOrders, scheduleMode, scheduleAnchorIso, scheduleIncludeClosed),
    [legacyOrders, scheduleAnchorIso, scheduleIncludeClosed, scheduleMode],
  );

  const scheduleReservationsByDate = useMemo(() => {
    const map = new Map<string, LegacyKdsOrder[]>();
    for (const o of scheduledTableOrders) {
      const iso = extractReservationIsoDate(o);
      if (!iso) continue;
      const list = map.get(iso) ?? [];
      list.push(o);
      map.set(iso, list);
    }
    return map;
  }, [scheduledTableOrders]);

  const scheduleStats = useMemo(() => {
    let guests = 0;
    let tables = 0;
    let pending = 0;
    for (const o of scheduledTableOrders) {
      const f = extractBookingDisplayFields(o);
      guests += f.guests ?? 0;
      tables += f.tables ?? 0;
      if (o.status.trim().toLowerCase() === "pending") pending += 1;
    }
    return { count: scheduledTableOrders.length, guests, tables, pending };
  }, [scheduledTableOrders]);

  const weekDates = useMemo(() => getBangkokWeekDates(scheduleAnchorIso), [scheduleAnchorIso]);

  const monthGrid = useMemo(() => {
    const y = Number(scheduleAnchorIso.slice(0, 4)) || curYm.year;
    const m = Number(scheduleAnchorIso.slice(5, 7)) || curYm.month;
    return { year: y, month: m, cells: getBangkokMonthCalendarGrid(y, m) };
  }, [curYm.month, curYm.year, scheduleAnchorIso]);

  const shiftSchedulePeriod = useCallback(
    (delta: number) => {
      if (scheduleMode === "day") {
        setScheduleAnchorIso((prev) => shiftIsoDate(prev, delta));
      } else if (scheduleMode === "week") {
        setScheduleAnchorIso((prev) => shiftIsoDate(prev, delta * 7));
      } else {
        setScheduleAnchorIso((prev) => {
          const y = Number(prev.slice(0, 4)) || curYm.year;
          const m = (Number(prev.slice(5, 7)) || curYm.month) - 1 + delta;
          const d = new Date(Date.UTC(y, m, 1));
          return d.toISOString().slice(0, 10);
        });
      }
    },
    [curYm.month, curYm.year, scheduleMode],
  );

  const schedulePeriodTitle = useMemo(() => {
    if (scheduleMode === "day") return formatThaiDate(scheduleAnchorIso);
    if (scheduleMode === "week" && weekDates.length === 7) {
      const a = weekDates[0];
      const b = weekDates[6];
      const d1 = Number(a.slice(8, 10));
      const m1 = THAI_MONTHS[Number(a.slice(5, 7)) - 1] || "";
      const d2 = Number(b.slice(8, 10));
      const m2 = THAI_MONTHS[Number(b.slice(5, 7)) - 1] || "";
      const y2 = b.slice(0, 4);
      return `สัปดาห์ ${d1} ${m1} – ${d2} ${m2} ${y2}`;
    }
    return formatThaiMonth(monthGrid.year, monthGrid.month);
  }, [monthGrid.month, monthGrid.year, scheduleAnchorIso, scheduleMode, weekDates]);

  const showLegacyOrders = showHotelLane || showReservationLane || showOtherLane;

  const incomingIndex = useMemo(() => {
    if (!unconfirmedLegacyOrders.length) return -1;
    const idx = unconfirmedLegacyOrders.findIndex((o) => legacyOrderKey(o) === incomingActiveKey);
    return idx >= 0 ? idx : 0;
  }, [incomingActiveKey, unconfirmedLegacyOrders]);

  const activeIncomingOrder =
    incomingOpen && incomingIndex >= 0 ? unconfirmedLegacyOrders[incomingIndex] : null;

  const stepIncomingModal = (delta: number) => {
    if (unconfirmedLegacyOrders.length <= 1) return;
    const nextIdx = (incomingIndex + delta + unconfirmedLegacyOrders.length) % unconfirmedLegacyOrders.length;
    openIncomingForOrder(unconfirmedLegacyOrders[nextIdx]);
  };

  const minimizeIncomingModal = () => {
    for (const o of unconfirmedLegacyOrders) dismissedKeysRef.current.add(legacyOrderKey(o));
    setIncomingOpen(false);
    incomingOpenRef.current = false;
  };

  const inc = useMemo(() => {
    if (!activeIncomingOrder) return null;
    const ord = activeIncomingOrder;
    const isRes = ord.source === "RESERVATION";
    const fields = isRes ? extractBookingDisplayFields(ord) : null;
    const { room, guest } = splitRoom(ord.room);
    const placed = parseLegacyTime(ord.createdAt || ord.timestamp || ord.time);
    const mins = elapsedMinutesFromDate(placed, nowMs);
    const previewUrl = driveSlipPreviewUrl(ord.slip);
    const modalItems = isRes
      ? legacyDisplayItems(ord).filter((it) => !isReservationSummaryItemName(it.name))
      : legacyDisplayItems(ord);
    return { ord, isRes, fields, room, guest, mins, previewUrl, modalItems };
  }, [activeIncomingOrder, nowMs]);

  const stats = useMemo(() => {
    const activeUnified = events.filter((e) => e.status !== "done" && e.status !== "cancelled");
    const lateUnified = activeUnified.filter((e) => {
      const timing = computeKdsTiming(e, nowMs);
      return timing.phase === "running" && timing.level === "late";
    }).length;
    const lateLegacy = pendingLegacyOrders.filter((o) => {
      // คิวจองล่วงหน้า (Scheduled) สำหรับวันนัดหมายไม่ถือว่ารอเกินเวลาครัว
      if (isFutureScheduledOrder(o, todayIso)) return false;
      const kitchen = reservationKitchenTiming(o, nowMs);
      if (kitchen) return kitchen.phase === "running" && kitchen.level === "late";
      const mins = elapsedMinutesFromDate(parseLegacyTime(o.createdAt || o.timestamp || o.time), nowMs);
      return mins != null && mins >= 20;
    }).length;
    const scheduledUnified = activeUnified.filter((e) => computeKdsTiming(e, nowMs).phase === "scheduled").length;
    return {
      pendingTotal: activeUnified.length - scheduledUnified + pendingLegacyOrders.length,
      scheduledTotal: scheduledUnified,
      unconfirmedTotal: unconfirmedLegacyOrders.length,
      lateTotal: lateUnified + lateLegacy,
    };
  }, [events, nowMs, pendingLegacyOrders, todayIso, unconfirmedLegacyOrders]);

  const clockHm = useMemo(() => {
    const d = new Date(nowMs);
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }, [nowMs]);

  const todayClosed = Boolean(dailySummary?.closed && dailySummary.date === bangkokDateKey());
  const currentBranchName = branches.find((b) => b.code === branchCode)?.name ?? branchCode;

  const cancelledForDaily = useMemo(() => {
    return legacyOrders.flatMap((order) => {
      const created = order.createdAt ? new Date(order.createdAt) : parseLegacyTime(order.timestamp || order.time);
      if (!created || Number.isNaN(created.getTime()) || bangkokDateKey(created) !== dailyDate) return [];
      return order.items
        .filter((it) => it.status.toLowerCase() === "cancelled")
        .map((it) => ({
          room: splitRoom(order.room).room,
          name: splitItemName(it.name).main,
          quantity: it.quantity,
          reason: it.cancelReason,
        }));
    });
  }, [dailyDate, legacyOrders]);

  const cancelledForMonthly = useMemo(() => {
    const targetMonth = `${monthlyYear}-${String(monthlyMonth).padStart(2, "0")}`;
    return legacyOrders.flatMap((order) => {
      const created = order.createdAt ? new Date(order.createdAt) : parseLegacyTime(order.timestamp || order.time);
      if (!created || Number.isNaN(created.getTime())) return [];
      const bkk = new Date(created.getTime() + 7 * 3600_000);
      const key = `${bkk.getUTCFullYear()}-${String(bkk.getUTCMonth() + 1).padStart(2, "0")}`;
      if (key !== targetMonth) return [];
      return order.items
        .filter((it) => it.status.toLowerCase() === "cancelled")
        .map((it) => ({
          room: splitRoom(order.room).room,
          name: splitItemName(it.name).main,
          quantity: it.quantity,
          reason: it.cancelReason,
        }));
    });
  }, [legacyOrders, monthlyMonth, monthlyYear]);

  const yearOptions = [curYm.year - 2, curYm.year - 1, curYm.year, curYm.year + 1];

  const renderLegacyCard = (order: LegacyKdsOrder, idx: number) => {
    const ordKey = legacyOrderKey(order);
    const key = `l:${ordKey || idx}`;
    const busy = busyKey === key;
    const isRes = order.source === "RESERVATION";
    const stLow = order.status.trim().toLowerCase();
    const bookingFields = isRes ? extractBookingDisplayFields(order) : null;
    const { room, guest } = splitRoom(order.room);
    const guestDisplay = isRes ? bookingFields?.guestName || "" : order.name || guest;
    const placed = parseLegacyTime(order.createdAt || order.timestamp || order.time);
    // A booking in the kitchen runs from the guest's slot; before the slot it only counts down.
    const kitchen = reservationKitchenTiming(order, nowMs);
    const beforeSlot = kitchen?.phase === "scheduled" ? kitchen : null;
    const mins = beforeSlot
      ? null
      : kitchen?.phase === "running"
        ? kitchen.elapsedMinutes
        : elapsedMinutesFromDate(placed, nowMs);
    const isFutureSched = isFutureScheduledOrder(order, todayIso);
    const isEscalated = stLow === "pending" && mins != null && mins >= UNCONFIRMED_ALARM_MINUTES;
    const level =
      stLow === "completed" || stLow === "cancelled"
        ? "done"
        : isFutureSched
          ? "ok"
          : isEscalated || (mins != null && mins >= 20)
            ? "late"
            : mins != null && mins >= 10
              ? "warn"
              : "ok";
    const allDisplayItems = legacyDisplayItems(order);
    const items = isRes
      ? allDisplayItems.filter((it) => !isReservationSummaryItemName(it.name))
      : allDisplayItems;
    const schedDateLabel = isFutureSched ? extractReservationIsoDate(order) : "";

    return (
      <article
        key={key}
        className={`${styles.card} ${isRes ? styles.cardReservation : ""} ${
          stLow === "pending" ? styles.cardPending : ""
        } ${isEscalated ? styles.cardAlarm : ""} ${
          level === "done"
            ? styles.cardDone
            : level === "late"
              ? styles.cardLate
              : level === "warn"
                ? styles.cardWarn
                : ""
        }`}
      >
        <div className={styles.cardHead}>
          <div style={{ minWidth: 0 }}>
            <div className={styles.badgeRow}>
              {order.queueNo && (
                <span className={`${styles.badge} ${isRes ? styles.badgeQueueRes : styles.badgeQueueHotel}`}>
                  คิว {order.queueNo}
                </span>
              )}
              <span
                className={`${styles.badge} ${
                  isRes
                    ? styles.badgeBooking
                    : order.source === "COOKIE"
                      ? styles.badgeCookie
                      : order.source === "HOTEL"
                        ? styles.badgeHotel
                        : styles.badgeStatus
                }`}
              >
                {isRes
                  ? "📅 จองโต๊ะ / คิว"
                  : order.source === "COOKIE"
                    ? "🍪 Cookie Orders"
                    : order.source === "HOTEL"
                      ? "🏨 Order Hotel"
                      : `📦 ${order.sheetName || order.source}`}
              </span>
              {stLow === "pending" && (
                <span className={`${styles.badge} ${styles.badgePending}`}>🔔 รอยืนยันรับ</span>
              )}
              {stLow === "scheduled" && (
                <span className={`${styles.badge} ${styles.badgeScheduled}`}>🗓️ จองล่วงหน้า</span>
              )}
              {stLow === "preparing" && (
                <span className={`${styles.badge} ${styles.badgePreparing}`}>🔥 กำลังทำ</span>
              )}
              {stLow === "ready" && (
                <span className={`${styles.badge} ${styles.badgeReady}`}>🍽 พร้อมเสิร์ฟ</span>
              )}
              {order.paidBeforePause && (
                <span className={`${styles.badge} ${styles.badgePaidEarly}`}>💳 จ่ายก่อนปิดรับ</span>
              )}
              {order.slip && (
                <a
                  href={order.slip}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`${styles.badge} ${styles.badgeSlip}`}
                >
                  🧾 ดูสลิป
                </a>
              )}
              {!order.slip && /alipay/i.test(order.payment) && (
                <span className={`${styles.badge} ${styles.badgeHotel}`}>Alipay: ชำระที่ห้อง</span>
              )}
              {!order.slip && /pay on delivery|collect at room|ส่งถึงห้อง/i.test(order.payment) && (
                <span className={`${styles.badge} ${styles.badgeHotel}`}>🚚 ชำระเมื่อส่งถึงห้อง</span>
              )}
              {!order.slip && /restaurant/i.test(order.payment) && (
                <span className={`${styles.badge} ${styles.badgeBooking}`}>💵 ชำระที่ร้าน</span>
              )}
            </div>
            <h3 className={styles.roomBig}>{room}</h3>
            <div className={styles.meta}>
              <span>สั่งเวลา {order.time || order.timestamp || "-"}</span>
              {order.orderId && <span>#{order.orderId}</span>}
              {guestDisplay && !isRes && <span>คุณ {guestDisplay}</span>}
            </div>
          </div>
          {isFutureSched && schedDateLabel ? (
            <span className={styles.timer} title="วันนัดหมายจองล่วงหน้า">
              🗓️ {schedDateLabel.slice(8, 10)}/{schedDateLabel.slice(5, 7)}
            </span>
          ) : beforeSlot ? (
            <span className={`${styles.timer} ${beforeSlot.prepSoon ? styles.timerWarn : ""}`}>
              ⏰ {formatScheduledLabel(beforeSlot.dueAtMs, nowMs)}
            </span>
          ) : (
            mins != null &&
            level !== "done" && (
              <span
                className={`${styles.timer} ${
                  level === "late" ? styles.timerLate : level === "warn" ? styles.timerWarn : ""
                }`}
              >
                {mins} นาที
              </span>
            )
          )}
        </div>

        {/* ข้อมูลการจองครบ 4 ส่วน: 1. ชื่อ 2. เบอร์โทร 3. วันที่และเวลา 4. การสั่งล่วงหน้า */}
        {isRes && bookingFields && (
          <div className={styles.bookingStrip}>
            <div className={styles.bookingStripRow}>
              <span className={styles.bookingStripLabel}>1. ชื่อ:</span>
              <strong>{bookingFields.guestName}</strong>
            </div>
            <div className={styles.bookingStripRow}>
              <span className={styles.bookingStripLabel}>2. เบอร์โทร:</span>
              {bookingFields.phone !== "-" ? (
                <a
                  href={`tel:${bookingFields.phone}`}
                  style={{ color: "#283937", fontWeight: 700, textDecoration: "none" }}
                >
                  {bookingFields.phone}
                </a>
              ) : (
                <strong>-</strong>
              )}
            </div>
            <div className={styles.bookingStripRow}>
              <span className={styles.bookingStripLabel}>3. วันที่/เวลา:</span>
              <strong>{bookingFields.dateTime}</strong>
            </div>
            <div className={styles.bookingStripRow}>
              <span className={styles.bookingStripLabel}>4. การสั่งล่วงหน้า:</span>
              <strong>{bookingFields.preorderLabel}</strong>
            </div>
            {(bookingFields.guests || bookingFields.zone || bookingFields.assignedTable || bookingFields.special) && (
              <div className={styles.bookingStripMeta}>
                {bookingFields.guests && (
                  <span>
                    จำนวน <strong>{bookingFields.guests} ท่าน</strong>
                    {bookingFields.tables ? ` (${bookingFields.tables} โต๊ะ)` : ""}
                  </span>
                )}
                {bookingFields.zone && (
                  <span>
                    โซน <strong>{bookingFields.zone}</strong>
                  </span>
                )}
                {bookingFields.assignedTable && (
                  <span>
                    โต๊ะ <strong>{bookingFields.assignedTable}</strong>
                  </span>
                )}
                {bookingFields.special && (
                  <span>
                    พิเศษ: <strong>{bookingFields.special}</strong>
                  </span>
                )}
              </div>
            )}
          </div>
        )}

        <div className={styles.items}>
          {items.length === 0 ? (
            <div className={styles.itemRow} style={{ fontSize: 13, color: "#7c817f" }}>
              {isRes ? "จองโต๊ะอย่างเดียว · ยังไม่ได้สั่งอาหารล่วงหน้า" : "ไม่พบรายการ"}
            </div>
          ) : (
            items.map((item) => {
              const parts = splitItemName(item.name);
              return (
                <div
                  key={`${key}-${item.index}`}
                  className={`${styles.itemRow} ${item.cancelled ? styles.itemCancelled : ""}`}
                >
                  <div>
                    <div className={styles.itemName}>
                      {parts.main}
                      {parts.english && <span className={styles.itemEn}>{parts.english}</span>}
                    </div>
                    {parts.note && <div className={styles.itemNote}>✎ {parts.note}</div>}
                    {item.cancelled && item.cancelReason && (
                      <div className={styles.itemEn}>ยกเลิก · {item.cancelReason}</div>
                    )}
                  </div>
                  <span className={styles.itemSide}>
                    {canManage && item.cancellable && item.rowIndex && (
                      <button
                        type="button"
                        disabled={busy}
                        className={styles.itemCancelBtn}
                        onClick={() => {
                          if (
                            window.confirm(
                              `ยืนยันยกเลิกรายการ "${parts.main}" (ห้อง ${room}) หรือไม่?\nหมายเหตุ: ระบบไม่คืนเงินอัตโนมัติ`,
                            )
                          ) {
                            void handleLegacyAction(order, { action: "cancelItem", rowIndex: item.rowIndex! });
                          }
                        }}
                      >
                        ✕ ยกเลิก
                      </button>
                    )}
                    {item.quantity && <span className={styles.qty}>×{item.quantity}</span>}
                  </span>
                </div>
              );
            })
          )}
        </div>

        <div className={styles.cardFoot}>
          <span className={styles.price}>฿{formatMoney(order.price)}</span>
          <div className={styles.btns}>
            {canTransition && stLow !== "completed" && stLow !== "cancelled" && (
              <button
                type="button"
                disabled={busy}
                className={styles.btnCancelTiny}
                title="ยกเลิก (ต้องระบุสาเหตุและรหัสหัวหน้างาน)"
                onClick={() => openSupervisorCancel(order)}
              >
                ยกเลิก
              </button>
            )}
            <button
              type="button"
              className={`${styles.btn} ${styles.btnPrint}`}
              title={isRes ? "พิมพ์ใบคิวออกที่ Bar Station" : "พิมพ์ใบออเดอร์ Bar"}
              onClick={() => triggerManualPrint({ kind: "legacy", order })}
            >
              {isRes ? "🖨 พิมพ์คิว" : "🖨 พิมพ์ Bar"}
            </button>
            {canTransition && stLow === "pending" && (
              <button
                type="button"
                disabled={busy}
                className={`${styles.btn} ${styles.btnPrimary}`}
                onClick={() => openIncomingForOrder(order)}
              >
                {busy ? "กำลังบันทึก…" : "✓ ยืนยันรับคิว"}
              </button>
            )}
            {canTransition && stLow === "scheduled" && (
              <>
                {bookingFields?.hasPreorder && (
                  <button
                    type="button"
                    disabled={busy}
                    className={`${styles.btn} ${styles.btnKitchen}`}
                    onClick={() => void handleLegacyAction(order, { action: "updateStatus", status: "Preparing" })}
                  >
                    🔥 ส่งเข้าครัวเลย
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy}
                  className={`${styles.btn} ${styles.btnPrimary}`}
                  onClick={() => void handleLegacyAction(order, { action: "updateStatus", status: "Completed" })}
                >
                  {busy ? "กำลังบันทึก…" : "✓ ลูกค้ามาถึงแล้ว"}
                </button>
              </>
            )}
            {canTransition && stLow === "preparing" && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  className={`${styles.btn} ${styles.btnReady}`}
                  onClick={() => void handleLegacyAction(order, { action: "updateStatus", status: "Ready" })}
                >
                  🍽 พร้อมเสิร์ฟ
                </button>
                <button
                  type="button"
                  disabled={busy}
                  className={`${styles.btn} ${styles.btnPrimary}`}
                  onClick={() => void handleLegacyAction(order, { action: "updateStatus", status: "Completed" })}
                >
                  {busy ? "กำลังบันทึก…" : "✓ เสิร์ฟแล้ว"}
                </button>
              </>
            )}
            {canTransition && stLow === "ready" && (
              <button
                type="button"
                disabled={busy}
                className={`${styles.btn} ${styles.btnPrimary}`}
                onClick={() => void handleLegacyAction(order, { action: "updateStatus", status: "Completed" })}
              >
                {busy ? "กำลังบันทึก…" : "✓ เสิร์ฟแล้ว"}
              </button>
            )}
          </div>
        </div>
      </article>
    );
  };

  const renderReservationTableRows = (rows: LegacyKdsOrder[]) => (
    <div className={styles.schedTableScroll}>
      <table className={styles.schedTable}>
        <thead>
          <tr>
            <th>คิว / รหัสจอง</th>
            <th>วันที่ &amp; รอบเวลา</th>
            <th>1. ชื่อ &amp; 2. เบอร์โทร</th>
            <th>จำนวน / โซน / โต๊ะ</th>
            <th>4. การสั่งล่วงหน้า</th>
            <th>สถานะ</th>
            <th>จัดการ</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={7} style={{ textAlign: "center", padding: "24px 12px", color: "#7c817f" }}>
                ไม่มีคิวจองโต๊ะในช่วงเวลานี้
              </td>
            </tr>
          ) : (
            rows.map((order, idx) => {
              const ordKey = legacyOrderKey(order);
              const busy = busyKey === `l:${ordKey || idx}`;
              const stLow = order.status.trim().toLowerCase();
              const fields = extractBookingDisplayFields(order);
              const iso = extractReservationIsoDate(order);
              const slot = extractReservationSlot(order);
              return (
                <tr key={`tbl-${ordKey || idx}`} className={stLow === "pending" ? styles.schedRowPending : undefined}>
                  <td>
                    <div className={styles.badgeRow}>
                      {order.queueNo && (
                        <span className={`${styles.badge} ${styles.badgeQueueRes}`}>คิว {order.queueNo}</span>
                      )}
                    </div>
                    <div style={{ fontWeight: 700, marginTop: 2 }}>{order.orderId || order.room}</div>
                  </td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    <div style={{ fontWeight: 700 }}>{iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "-"}</div>
                    <div style={{ fontSize: 12, color: "#5c574d" }}>{slot}</div>
                  </td>
                  <td>
                    <div style={{ fontWeight: 700 }}>{fields.guestName}</div>
                    {fields.phone !== "-" ? (
                      <a href={`tel:${fields.phone}`} style={{ fontSize: 12, color: "#2d5963", fontWeight: 600, textDecoration: "none" }}>
                        📞 {fields.phone}
                      </a>
                    ) : (
                      <span style={{ fontSize: 12, color: "#7c817f" }}>-</span>
                    )}
                  </td>
                  <td>
                    <div>
                      <strong>{fields.guests || "-"} ท่าน</strong>
                      {fields.tables ? ` (${fields.tables} โต๊ะ)` : ""}
                    </div>
                    <div style={{ fontSize: 12, color: "#5c574d" }}>
                      {fields.zone || "ห้องแอร์"}
                      {fields.assignedTable ? ` · โต๊ะ ${fields.assignedTable}` : ""}
                    </div>
                    {fields.special && <div style={{ fontSize: 11.5, color: "#8a5e12" }}>✎ {fields.special}</div>}
                  </td>
                  <td>
                    <div style={{ fontWeight: 600 }}>{fields.preorderLabel}</div>
                    {order.slip && (
                      <a
                        href={order.slip}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={`${styles.badge} ${styles.badgeSlip}`}
                        style={{ marginTop: 4 }}
                      >
                        🧾 ดูสลิป
                      </a>
                    )}
                  </td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    {stLow === "pending" && <span className={`${styles.badge} ${styles.badgePending}`}>🔔 รอยืนยันรับ</span>}
                    {stLow === "scheduled" && <span className={`${styles.badge} ${styles.badgeScheduled}`}>🗓️ จองล่วงหน้า</span>}
                    {stLow === "preparing" && <span className={`${styles.badge} ${styles.badgePreparing}`}>🔥 กำลังทำ</span>}
                    {stLow === "ready" && <span className={`${styles.badge} ${styles.badgeReady}`}>🍽 พร้อมเสิร์ฟ</span>}
                    {stLow === "completed" && <span className={`${styles.badge} ${styles.badgeReady}`}>✓ เสร็จแล้ว</span>}
                    {stLow === "cancelled" && <span className={`${styles.badge} ${styles.badgeCookie}`}>✕ ยกเลิก</span>}
                  </td>
                  <td>
                    <div className={styles.schedActions}>
                      {canTransition && stLow === "pending" && (
                        <button
                          type="button"
                          disabled={busy}
                          className={`${styles.schedBtnSm} ${styles.schedBtnSmPrimary}`}
                          onClick={() => openIncomingForOrder(order)}
                        >
                          ✓ ยืนยันรับคิว
                        </button>
                      )}
                      {canTransition && stLow === "scheduled" && (
                        <>
                          {fields.hasPreorder && (
                            <button
                              type="button"
                              disabled={busy}
                              className={styles.schedBtnSm}
                              onClick={() => void handleLegacyAction(order, { action: "updateStatus", status: "Preparing" })}
                            >
                              🔥 ส่งครัว
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busy}
                            className={`${styles.schedBtnSm} ${styles.schedBtnSmPrimary}`}
                            onClick={() => void handleLegacyAction(order, { action: "updateStatus", status: "Completed" })}
                          >
                            ✓ มาถึงแล้ว
                          </button>
                        </>
                      )}
                      {(stLow === "preparing" || stLow === "ready") && canTransition && (
                        <button
                          type="button"
                          disabled={busy}
                          className={`${styles.schedBtnSm} ${styles.schedBtnSmPrimary}`}
                          onClick={() => void handleLegacyAction(order, { action: "updateStatus", status: "Completed" })}
                        >
                          ✓ เสิร์ฟแล้ว
                        </button>
                      )}
                      <button
                        type="button"
                        className={styles.schedBtnSm}
                        title="พิมพ์ใบคิวออกที่ Bar Station"
                        onClick={() => triggerManualPrint({ kind: "legacy", order })}
                      >
                        🖨 พิมพ์คิว
                      </button>
                      {canTransition && stLow !== "completed" && stLow !== "cancelled" && (
                        <button
                          type="button"
                          disabled={busy}
                          className={styles.btnCancelTiny}
                          title="ยกเลิก (ต้องระบุสาเหตุและรหัสหัวหน้างาน)"
                          onClick={() => openSupervisorCancel(order)}
                        >
                          ยกเลิก
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );

  return (
    <div className={styles.root}>
      {/* Top Bar matching original restaurant-kds */}
      <header className={styles.topbar}>
        <div className={styles.topRow}>
          <div className={styles.titleGroup}>
            <h1 className={styles.title}>KITCHEN · {currentBranchName}</h1>
            <p className={styles.sub}>
              หน้าจอครัวรวม · In-Room Dining (Sheets เดิม) · Booking Pre-order · Cookie Orders
              {!canTransition && " (โหมดดูอย่างเดียว)"}
            </p>
          </div>

          <div className={styles.statsInline}>
            <div className={styles.statBox}>
              <span className={styles.statBoxNum}>{stats.pendingTotal}</span>
              <span className={styles.statBoxLabel}>ออเดอร์ค้าง</span>
            </div>
            {stats.scheduledTotal > 0 && (
              <div className={styles.statBox}>
                <span className={styles.statBoxNum}>{stats.scheduledTotal}</span>
                <span className={styles.statBoxLabel}>นัดล่วงหน้า</span>
              </div>
            )}
            <div
              className={`${styles.statBox} ${
                alarmActive ? styles.statBoxAlarm : stats.unconfirmedTotal > 0 ? styles.statBoxPending : ""
              }`}
              style={{ cursor: stats.unconfirmedTotal > 0 ? "pointer" : undefined }}
              onClick={() => {
                if (unconfirmedLegacyOrders.length > 0) openIncomingForOrder(unconfirmedLegacyOrders[0]);
              }}
            >
              <span className={styles.statBoxNum}>{stats.unconfirmedTotal}</span>
              <span className={styles.statBoxLabel}>รอยืนยันรับคิว</span>
            </div>
            <div className={`${styles.statBox} ${stats.lateTotal > 0 ? styles.statBoxLate : ""}`}>
              <span className={styles.statBoxNum}>{stats.lateTotal}</span>
              <span className={styles.statBoxLabel}>รอเกิน 20 นาที</span>
            </div>
            <div className={styles.statBox} style={{ minWidth: 124 }}>
              <span className={styles.statBoxNum}>{clockHm}</span>
              <span className={`${styles.statusDot} ${isOffline ? styles.statusDotOffline : ""}`}>
                <span className={`${styles.dot} ${isOffline ? styles.dotOffline : ""}`} />
                {lastSyncedAt ? `อัปเดต ${lastSyncedAt.toLocaleTimeString("th-TH", { hour12: false })}` : "กำลังโหลด"}
              </span>
            </div>
          </div>
        </div>

        <div className={styles.controls}>
          {branches.length > 1 && (
            <select
              className={styles.select}
              value={branchCode}
              onChange={(e) => handleBranchChange(e.target.value)}
              aria-label="เลือกสาขา"
            >
              {branches.map((branch) => (
                <option key={branch.code} value={branch.code}>
                  {branch.name} ({branch.code})
                </option>
              ))}
            </select>
          )}

          {hotelIntake && <HotelIntakeButton state={hotelIntake} canManage={canManage} onOpenModal={openIntakeModal} />}

          <button
            type="button"
            className={`${styles.toolBtn} ${soundEnabled ? styles.toolBtnOn : ""}`}
            onClick={() => {
              const next = !soundEnabled;
              setSoundEnabled(next);
              if (next) playChime();
            }}
          >
            {soundEnabled ? "🔊 เสียงเตือนเปิดอยู่" : "🔇 เปิดเสียงเตือน"}
          </button>

          {branchCode === "RATCHAYOTHIN" && legacyConfigured && (
            <button
              type="button"
              className={`${styles.toolBtn} ${reservationViewMode === "table" ? styles.toolBtnOn : ""}`}
              onClick={() => {
                const next = reservationViewMode === "table" ? "cards" : "table";
                setReservationViewMode(next);
                if (next === "table" && typeFilter !== "all" && typeFilter !== "booking") {
                  setTypeFilter("booking");
                }
              }}
            >
              {reservationViewMode === "table" ? "📋 ดูคิวจองแบบการ์ด" : "🗓️ ตารางคิวจอง (วัน/สัปดาห์/เดือน)"}
            </button>
          )}

          {branchCode === "RATCHAYOTHIN" && legacyConfigured && (
            <button
              type="button"
              disabled={syncingRsv}
              className={styles.toolBtn}
              onClick={() => void handleSyncReservations()}
            >
              {syncingRsv ? "⏳ กำลังซิงก์…" : "🔄 ซิงก์คิวจอง"}
            </button>
          )}

          {canViewReports && reservationSheetUrl && (
            <a href={reservationSheetUrl} target="_blank" rel="noopener noreferrer" className={styles.toolBtn}>
              📅 ชีตจองคิว
            </a>
          )}

          {canViewReports && sheetUrl && (
            <a href={sheetUrl} target="_blank" rel="noopener noreferrer" className={styles.toolBtn}>
              📊 Sheets
            </a>
          )}

          <button type="button" className={styles.toolBtn} onClick={toggleFullscreen}>
            ⛶ เต็มจอ
          </button>

          {canViewReports && (
            <button
              type="button"
              className={`${styles.toolBtn} ${todayClosed ? styles.toolBtnClosed : styles.toolBtnGold}`}
              onClick={openDailyModal}
            >
              🧾 {todayClosed ? "ปิดรอบแล้ว · ดูรายงาน" : "ปิดรอบการขาย"}
            </button>
          )}

          {canViewReports && (
            <button type="button" className={`${styles.toolBtn} ${styles.toolBtnGold}`} onClick={openMonthlyModal}>
              📅 ปิดรอบรายเดือน
            </button>
          )}

          <button type="button" className={styles.toolBtn} onClick={() => void fetchAllQueues()}>
            ↻ รีเฟรช
          </button>
        </div>
      </header>

      {errorMessage && <div className={styles.alert}>⚠️ {errorMessage}</div>}

      {hotelIntake && (
        <HotelIntakeBanner state={hotelIntake} nowMs={nowMs} canManage={canManage} onOpenModal={openIntakeModal} />
      )}

      {/* Pending Confirmation Alert Banner */}
      {unconfirmedLegacyOrders.length > 0 && (
        <div className={`${styles.pendingBanner} ${alarmActive ? styles.pendingBannerAlarm : ""}`}>
          <div className={styles.pendingBannerLeft}>
            <span style={{ fontSize: 22 }}>{alarmActive ? "🚨" : "🔔"}</span>
            <div>
              <div className={styles.pendingBannerTitle}>
                {alarmActive
                  ? `ฉุกเฉิน! มีรายการรอยืนยันรับคิวเกิน 5 นาที (${unconfirmedLegacyOrders.length} รายการ)`
                  : `มี ${unconfirmedLegacyOrders.length} รายการรอยืนยันรับเข้าคิว`}
              </div>
              <div className={styles.pendingBannerSub}>
                {alarmActive
                  ? `ส่งเสียงแจ้งเตือนความดังสูงสุดต่อเนื่อง 1 นาที (เหลือ ${alarmLeftSec} วินาที) — กดยืนยันรับคิวเพื่อหยุดเสียง`
                  : "กดเปิดหน้าต่างเพื่อตรวจสอบข้อมูลครบ 4 ส่วน / สลิป และกดยืนยันรับคิว (H / R)"}
              </div>
            </div>
          </div>
          <button
            type="button"
            className={`${styles.btn} ${styles.btnPrimary}`}
            onClick={() => openIncomingForOrder(unconfirmedLegacyOrders[0])}
          >
            ✓ เปิดหน้าต่างยืนยันรับคิว
          </button>
        </div>
      )}

      {/* Filter Pills */}
      <div className={styles.filters}>
        {([
          ["all", "ทุกช่องทาง"],
          ["legacy", `🏨 Order Hotel / คิว H (${hotelSheetCount})`],
          ["booking", `📅 คิวจองโต๊ะ / คิว R (${reservationSheetCount})`],
          ["cookie_order", `🍪 ออเดอร์คุกกี้ / คิว C (${cookieSheetCount})`],
          ["hotel_order", "In-Room (CRM Hub)"],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={`${styles.pill} ${typeFilter === key ? styles.pillActive : ""}`}
            onClick={() => setTypeFilter(key)}
          >
            {label}
          </button>
        ))}

        <span style={{ width: 6 }} />
        {([
          ["active", "คิวค้าง"],
          ["pending", `🔔 รอยืนยันรับ (${unconfirmedLegacyOrders.length})`],
          ["scheduled", "🗓️ จองล่วงหน้า"],
          ["acknowledged", "🔥 กำลังทำ"],
          ["done", "เสร็จแล้ว"],
          ["all", "ทั้งหมด"],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={`${styles.pill} ${statusFilter === key ? styles.pillActive : ""}`}
            onClick={() => setStatusFilter(key)}
          >
            {label}
          </button>
        ))}
      </div>

      {/* แถบที่ 1: คิว Order Hotel (In-Room Dining · คิว H) แยกชัดเจน */}
      {showHotelLane && (
        <section className={`${styles.laneSection} ${styles.laneHotel}`}>
          <div className={styles.laneHeader}>
            <div className={styles.laneTitleGroup}>
              <h2 className={styles.laneTitle}>🏨 คิว Order Hotel · In-Room Dining (คิว H)</h2>
              <span className={styles.laneCount}>{visibleHotelOrders.length}</span>
            </div>
            <span style={{ fontSize: 12, color: "#7c817f" }}>แผ่นงาน: Orders</span>
          </div>
          {visibleHotelOrders.length === 0 ? (
            <div className={styles.laneEmpty}>ไม่มีคิว Order Hotel (In-Room Dining) ค้างในขณะนี้</div>
          ) : (
            <div className={styles.grid} style={{ marginBottom: 0 }}>
              {visibleHotelOrders.map((order, idx) => renderLegacyCard(order, idx))}
            </div>
          )}
        </section>
      )}

      {/* แถบที่ 2: คิวจองโต๊ะ (Reservation Queue · คิว R) พร้อมสลับมุมมอง การ์ด / ตาราง วัน-สัปดาห์-เดือน */}
      {showReservationLane && (
        <section className={`${styles.laneSection} ${styles.laneReservation}`}>
          <div className={styles.laneHeader}>
            <div className={styles.laneTitleGroup}>
              <h2 className={styles.laneTitle}>📅 คิวจองโต๊ะ (คิว R)</h2>
              <span className={`${styles.laneCount} ${styles.laneCountRes}`}>
                {reservationViewMode === "table" ? scheduleStats.count : visibleReservationOrders.length}
              </span>
            </div>

            <div className={styles.viewToggleGroup} role="group" aria-label="รูปแบบการแสดงคิวจองโต๊ะ">
              <button
                type="button"
                className={`${styles.viewToggleBtn} ${reservationViewMode === "cards" ? styles.viewToggleBtnActive : ""}`}
                onClick={() => setReservationViewMode("cards")}
              >
                📋 แบบการ์ด
              </button>
              <button
                type="button"
                className={`${styles.viewToggleBtn} ${reservationViewMode === "table" ? styles.viewToggleBtnActive : ""}`}
                onClick={() => setReservationViewMode("table")}
              >
                🗓️ แบบตาราง (วัน / สัปดาห์ / เดือน)
              </button>
            </div>
          </div>

          {reservationViewMode === "cards" ? (
            visibleReservationOrders.length === 0 ? (
              <div className={styles.laneEmpty}>ไม่มีคิวจองโต๊ะค้างในหมวดนี้ — กด &quot;🗓️ แบบตาราง&quot; เพื่อดูคิวจองล่วงหน้ารายวัน / สัปดาห์ / เดือน</div>
            ) : (
              <div className={styles.grid} style={{ marginBottom: 0 }}>
                {visibleReservationOrders.map((order, idx) => renderLegacyCard(order, idx))}
              </div>
            )
          ) : (
            <div className={styles.schedWrap}>
              {/* Schedule Controls: Day / Week / Month + Date Nav */}
              <div className={styles.schedToolbar}>
                <div className={styles.viewToggleGroup} role="group" aria-label="ช่วงเวลาตารางคิวจอง">
                  {([
                    ["day", "รายวัน"],
                    ["week", "รายสัปดาห์"],
                    ["month", "รายเดือน"],
                  ] as const).map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      className={`${styles.viewToggleBtn} ${scheduleMode === mode ? styles.viewToggleBtnActive : ""}`}
                      onClick={() => setScheduleMode(mode)}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className={styles.schedNav}>
                  <button type="button" className={styles.schedBtnSm} onClick={() => shiftSchedulePeriod(-1)}>
                    ‹ ก่อนหน้า
                  </button>
                  <button type="button" className={styles.schedBtnSm} onClick={() => setScheduleAnchorIso(todayIso)}>
                    วันนี้
                  </button>
                  <button type="button" className={styles.schedBtnSm} onClick={() => shiftSchedulePeriod(1)}>
                    ถัดไป ›
                  </button>
                  <input
                    type="date"
                    aria-label="เลือกวันที่ดูตารางคิวจอง"
                    value={scheduleAnchorIso}
                    onChange={(e) => {
                      if (e.target.value) setScheduleAnchorIso(e.target.value);
                    }}
                    className={styles.select}
                    style={{ minHeight: 32, fontSize: 12, padding: "0 10px" }}
                  />
                  <span className={styles.schedPeriodLabel}>{schedulePeriodTitle}</span>
                </div>
              </div>

              {/* Summary KPIs + Include Closed Toggle */}
              <div className={styles.schedSummaryRow}>
                <span className={styles.schedChipStat}>📅 {scheduleStats.count} คิว</span>
                <span className={styles.schedChipStat}>👥 รวม {scheduleStats.guests} ท่าน</span>
                <span className={styles.schedChipStat}>🪑 {scheduleStats.tables} โต๊ะ</span>
                {scheduleStats.pending > 0 && (
                  <span className={styles.schedChipStat} style={{ background: "#fbf0d9", borderColor: "#d8a645", color: "#8a5e12" }}>
                    🔔 รอยืนยันรับ {scheduleStats.pending} คิว
                  </span>
                )}
                <label style={{ display: "inline-flex", alignItems: "center", gap: 6, marginLeft: "auto", cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={scheduleIncludeClosed}
                    onChange={(e) => setScheduleIncludeClosed(e.target.checked)}
                  />
                  <span>แสดงคิวที่เสร็จสิ้น / ยกเลิกแล้ว</span>
                </label>
              </div>

              {/* Weekly 7-Day Grid */}
              {scheduleMode === "week" && (
                <div className={styles.weekGrid}>
                  {weekDates.map((iso, i) => {
                    const dayOrders = scheduleReservationsByDate.get(iso) ?? [];
                    const dayGuests = dayOrders.reduce((sum, o) => sum + (extractBookingDisplayFields(o).guests ?? 0), 0);
                    const isToday = iso === todayIso;
                    return (
                      <div key={iso} className={`${styles.weekCol} ${isToday ? styles.weekColToday : ""}`}>
                        <button
                          type="button"
                          className={styles.weekColHead}
                          title="คลิกเพื่อดูตารางรายวัน"
                          onClick={() => {
                            setScheduleAnchorIso(iso);
                            setScheduleMode("day");
                          }}
                        >
                          <div>
                            <span className={styles.weekDayName}>{THAI_WEEKDAYS_MON[i]} {isToday ? "· วันนี้" : ""}</span>
                            <span className={styles.weekDayNum}>{Number(iso.slice(8, 10))}</span>
                          </div>
                          {dayOrders.length > 0 && (
                            <span className={styles.monthCellCount}>{dayOrders.length} คิว · {dayGuests} ท่าน</span>
                          )}
                        </button>
                        {dayOrders.length === 0 ? (
                          <div style={{ fontSize: 11, color: "#a39f95", padding: "6px 2px" }}>ว่าง</div>
                        ) : (
                          dayOrders.map((ord) => {
                            const f = extractBookingDisplayFields(ord);
                            const isPend = ord.status.trim().toLowerCase() === "pending";
                            return (
                              <button
                                key={`wk-${legacyOrderKey(ord)}`}
                                type="button"
                                className={`${styles.weekChip} ${isPend ? styles.weekChipPending : ""}`}
                                onClick={() => {
                                  if (isPend) openIncomingForOrder(ord);
                                  else triggerManualPrint({ kind: "legacy", order: ord });
                                }}
                                title={isPend ? "คลิกเพื่อยืนยันรับคิว" : "คลิกเพื่อพิมพ์ใบคิว Bar Station"}
                              >
                                <strong>
                                  {ord.queueNo ? `${ord.queueNo} · ` : ""}
                                  {extractReservationSlot(ord).slice(0, 5)}
                                </strong>
                                <span>
                                  {f.guestName} ({f.guests || "-"} ท่าน)
                                </span>
                              </button>
                            );
                          })
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Monthly Calendar Grid */}
              {scheduleMode === "month" && (
                <>
                  <div className={styles.monthGridHead}>
                    {THAI_WEEKDAYS_MON.map((d) => (
                      <div key={d}>{d}</div>
                    ))}
                  </div>
                  <div className={styles.monthGrid}>
                    {monthGrid.cells.map((cell) => {
                      const dayOrders = scheduleReservationsByDate.get(cell.iso) ?? [];
                      const dayGuests = dayOrders.reduce((sum, o) => sum + (extractBookingDisplayFields(o).guests ?? 0), 0);
                      const hasPending = dayOrders.some((o) => o.status.trim().toLowerCase() === "pending");
                      return (
                        <button
                          key={cell.iso}
                          type="button"
                          className={`${styles.monthCell} ${!cell.inMonth ? styles.monthCellMuted : ""} ${
                            cell.iso === todayIso ? styles.monthCellToday : ""
                          } ${cell.iso === scheduleAnchorIso ? styles.monthCellSelected : ""}`}
                          onClick={() => {
                            setScheduleAnchorIso(cell.iso);
                            setScheduleMode("day");
                          }}
                        >
                          <div className={styles.monthCellTop}>
                            <strong style={{ fontSize: 13 }}>{cell.day}</strong>
                            {dayOrders.length > 0 && (
                              <span
                                className={styles.monthCellCount}
                                style={hasPending ? { background: "#b5523b" } : undefined}
                              >
                                {dayOrders.length} ({dayGuests}ท.)
                              </span>
                            )}
                          </div>
                          {dayOrders.slice(0, 2).map((ord) => (
                            <div key={`mc-${legacyOrderKey(ord)}`} className={styles.monthCellPreview}>
                              {extractReservationSlot(ord).slice(0, 5)} {extractBookingDisplayFields(ord).guestName}
                            </div>
                          ))}
                          {dayOrders.length > 2 && (
                            <div className={styles.monthCellPreview} style={{ color: "#8a5e12", fontWeight: 600 }}>
                              +{dayOrders.length - 2} คิว
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </>
              )}

              {/* Chronological Reservation Table (shown for Day, Week, and Month) */}
              {renderReservationTableRows(scheduledTableOrders)}
            </div>
          )}
        </section>
      )}

      {/* แถบที่ 3: ออเดอร์คุกกี้ (คิว C) และช่องทางแผ่นงานอื่นๆ ในอนาคต */}
      {showOtherLane && (
        <section className={`${styles.laneSection} ${styles.laneCookie}`}>
          <div className={styles.laneHeader}>
            <div className={styles.laneTitleGroup}>
              <h2 className={styles.laneTitle}>🍪 ออเดอร์คุกกี้ (คิว C) &amp; ช่องทางอื่นๆ</h2>
              <span className={`${styles.laneCount} ${styles.laneCountCookie}`}>{visibleOtherChannelOrders.length}</span>
            </div>
            <span style={{ fontSize: 12, color: "#7c817f" }}>แผ่นงาน: Cookie Orders / อื่นๆ</span>
          </div>
          {visibleOtherChannelOrders.length === 0 ? (
            <div className={styles.laneEmpty}>ไม่มีออเดอร์คุกกี้ค้างในขณะนี้</div>
          ) : (
            <div className={styles.grid} style={{ marginBottom: 0 }}>
              {visibleOtherChannelOrders.map((order, idx) => renderLegacyCard(order, idx))}
            </div>
          )}
        </section>
      )}

      {/* CRM Unified Queue Cards */}
      {visibleUnifiedEvents.length > 0 && (
        <section>
          <h2 className={styles.sectionHeading}>
            📋 คิว CRM Unified ({visibleUnifiedEvents.length})
          </h2>
          <div className={styles.grid}>
            {visibleUnifiedEvents.map((event) => {
              const timing = computeKdsTiming(event, nowMs);
              const isFinished = event.status === "done" || event.status === "cancelled";
              const level = timing.phase === "running" ? timing.level : "ok";
              const levelClass = isFinished
                ? styles.cardDone
                : level === "late"
                  ? styles.cardLate
                  : level === "warn"
                    ? styles.cardWarn
                    : "";
              const timerClass =
                timing.phase === "scheduled"
                  ? timing.prepSoon
                    ? styles.timerWarn
                    : ""
                  : level === "late"
                    ? styles.timerLate
                    : level === "warn"
                      ? styles.timerWarn
                      : "";
              const timerText =
                timing.phase === "scheduled"
                  ? `⏰ ${formatScheduledLabel(timing.dueAtMs, nowMs)}`
                  : `${timing.elapsedMinutes} นาที`;
              const typeBadgeClass =
                event.eventType === "booking"
                  ? styles.badgeBooking
                  : event.eventType === "cookie_order"
                    ? styles.badgeCookie
                    : styles.badgeHotel;
              const busy = busyKey === `u:${event.id}`;

              return (
                <article key={event.id} className={`${styles.card} ${levelClass}`}>
                  <div className={styles.cardHead}>
                    <div style={{ minWidth: 0 }}>
                      <div className={styles.badgeRow}>
                        <span className={`${styles.badge} ${typeBadgeClass}`}>{EVENT_TYPE_LABEL[event.eventType]}</span>
                        <span className={`${styles.badge} ${styles.badgeStatus}`}>{STATUS_LABEL[event.status]}</span>
                      </div>
                      <h3 className={styles.guestName}>
                        {event.room ? `ห้อง ${event.room} · ` : ""}
                        {event.displayName}
                      </h3>
                      <div className={styles.meta}>
                        {event.externalId && <span>#{event.externalId}</span>}
                        {event.partySize && <span>{event.partySize} ท่าน</span>}
                        {event.pickupDate && <span>รับ {event.pickupDate}</span>}
                        {event.pickupSlot && <span>{event.pickupSlot}</span>}
                      </div>
                    </div>
                    {!isFinished && <span className={`${styles.timer} ${timerClass}`}>{timerText}</span>}
                  </div>

                  <div className={styles.items}>
                    {event.items.length === 0 ? (
                      <div className={styles.itemRow}>ไม่มีรายการสินค้า</div>
                    ) : (
                      event.items.map((item, idx) => (
                        <div key={`${event.id}-${idx}`} className={styles.itemRow}>
                          <div>
                            <div className={styles.itemName}>{item.name || "รายการอาหาร"}</div>
                            {item.note && <div className={styles.itemNote}>{item.note}</div>}
                          </div>
                          <span className={styles.qty}>×{item.quantity ?? 1}</span>
                        </div>
                      ))
                    )}
                  </div>

                  <div className={styles.cardFoot}>
                    <div className={styles.btns}>
                      <button
                        type="button"
                        className={`${styles.btn} ${styles.btnPrint}`}
                        onClick={() => triggerManualPrint({ kind: "unified", event })}
                      >
                        🖨 พิมพ์ใบงาน
                      </button>
                      {canTransition && event.status === "new" && (
                        <button
                          type="button"
                          disabled={busy}
                          className={`${styles.btn} ${styles.btnPrimary}`}
                          onClick={() => void handleUnifiedTransition(event, "acknowledge")}
                        >
                          รับทราบคิว
                        </button>
                      )}
                      {canTransition && (event.status === "acknowledged" || event.status === "ready" || event.status === "preparing") && (
                        <button
                          type="button"
                          disabled={busy}
                          className={`${styles.btn} ${styles.btnPrimary}`}
                          onClick={() => void handleUnifiedTransition(event, "done")}
                        >
                          ✓ เสร็จสิ้น
                        </button>
                      )}
                      {canManage && !isFinished && (
                        <button
                          type="button"
                          disabled={busy}
                          className={`${styles.btn} ${styles.btnCancel}`}
                          onClick={() => void handleUnifiedTransition(event, "cancel")}
                        >
                          ยกเลิก
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {/* Empty state matching screenshot */}
      {visibleUnifiedEvents.length === 0 && !showLegacyOrders && (
        <div className={styles.empty}>
          <p style={{ margin: "0 0 8px", fontSize: 13, letterSpacing: "0.24em", color: "#96722a" }}>
            {currentBranchName.toUpperCase()}
          </p>
          <h2 className={styles.emptyTitle}>ไม่มีออเดอร์ค้าง</h2>
          <p style={{ margin: 0, fontSize: 14 }}>
            ทำอาหารครบทุกออเดอร์แล้ว — ระบบจะแจ้งเตือนเมื่อมีออเดอร์ใหม่
            {legacyConfigured ? " (เชื่อม Google Sheets เดิมแล้ว)" : ""}
          </p>
        </div>
      )}

      {nextCursor && (
        <div className={styles.loadMoreWrap}>
          <button type="button" className={styles.toolBtn} onClick={() => void fetchAllQueues(nextCursor)}>
            โหลดคิวเพิ่มเติม
          </button>
        </div>
      )}

      {/* Confirmation Modal (หน้าต่างยืนยันรับคิว) */}
      {inc && (
        <div className={styles.modalBackdrop}>
          <div className={`${styles.modalCard} ${alarmActive ? styles.cardAlarm : ""}`}>
            {alarmActive && (
              <div className={styles.incAlarmStrip}>
                <span>🚨 แจ้งเตือนฉุกเฉิน! มีรายการรอยืนยันเกิน 5 นาที</span>
                <span>เหลือ {alarmLeftSec}s</span>
              </div>
            )}
            <div className={styles.modalHead}>
              <div>
                <div className={styles.badgeRow}>
                  <span
                    className={`${styles.badge} ${
                      inc.isRes
                        ? styles.badgeBooking
                        : inc.ord.source === "COOKIE"
                          ? styles.badgeCookie
                          : inc.ord.source === "HOTEL"
                            ? styles.badgeHotel
                            : styles.badgeStatus
                    }`}
                  >
                    {inc.isRes
                      ? "📅 จองคิว / จองโต๊ะ · รัชโยธิน"
                      : inc.ord.source === "COOKIE"
                        ? "🍪 ออเดอร์คุกกี้ (Cookie Orders)"
                        : inc.ord.source === "HOTEL"
                          ? "🏨 ออเดอร์โรงแรม (In-Room)"
                          : `📦 ${inc.ord.sheetName || inc.ord.source}`}
                  </span>
                  {inc.ord.paidBeforePause && (
                    <span className={`${styles.badge} ${styles.badgePaidEarly}`}>💳 จ่ายก่อนปิดรับ</span>
                  )}
                  {inc.mins != null && (
                    <span
                      className={`${styles.timer} ${
                        inc.mins >= UNCONFIRMED_ALARM_MINUTES ? styles.timerLate : inc.mins >= 10 ? styles.timerWarn : ""
                      }`}
                    >
                      รอ {inc.mins} นาที
                    </span>
                  )}
                </div>
                <h2 className={styles.modalTitle} style={{ marginTop: 6 }}>
                  {inc.isRes
                    ? `ยืนยันรับคิวจอง ${inc.ord.bookingMeta?.bookingCode || inc.room}`
                    : `ยืนยันรับคิวออเดอร์ห้อง ${inc.room}`}
                </h2>
                <p className={styles.modalSub}>
                  เวลาส่งคำสั่ง {inc.ord.time || inc.ord.timestamp || "-"}
                  {inc.ord.orderId ? ` · #${inc.ord.orderId}` : ""}
                </p>
                {unconfirmedLegacyOrders.length > 1 && (
                  <div className={styles.incNav}>
                    <button type="button" className={styles.incNavBtn} onClick={() => stepIncomingModal(-1)}>
                      ‹ ก่อนหน้า
                    </button>
                    <span style={{ fontSize: 12, color: "#7c817f", fontWeight: 600 }}>
                      รอยืนยัน {incomingIndex + 1} / {unconfirmedLegacyOrders.length}
                    </span>
                    <button type="button" className={styles.incNavBtn} onClick={() => stepIncomingModal(1)}>
                      ถัดไป ›
                    </button>
                  </div>
                )}
              </div>
              <button type="button" className={styles.toolBtn} onClick={minimizeIncomingModal} title="พับหน้าต่างไว้ก่อน">
                ✕
              </button>
            </div>

            <div className={styles.modalBody}>
              {incomingError && <div className={styles.alert} style={{ marginBottom: 0 }}>⚠️ {incomingError}</div>}

              {inc.isRes && inc.fields ? (
                <div className={styles.incInfoGrid}>
                  <div className={styles.incInfoCell}>
                    <span className={styles.incInfoLabel}>1. ชื่อผู้จอง</span>
                    <strong>{inc.fields.guestName}</strong>
                  </div>
                  <div className={styles.incInfoCell}>
                    <span className={styles.incInfoLabel}>2. เบอร์โทรศัพท์</span>
                    <strong>{inc.fields.phone}</strong>
                  </div>
                  <div className={styles.incInfoCell}>
                    <span className={styles.incInfoLabel}>3. วันที่ และ เวลาจอง</span>
                    <strong>{inc.fields.dateTime}</strong>
                  </div>
                  <div className={styles.incInfoCell}>
                    <span className={styles.incInfoLabel}>4. การสั่งอาหารล่วงหน้า</span>
                    <strong>{inc.fields.preorderLabel}</strong>
                  </div>
                  {inc.fields.guests && (
                    <div className={styles.incInfoCell}>
                      <span className={styles.incInfoLabel}>จำนวนผู้เข้าใช้บริการ</span>
                      <strong>
                        {inc.fields.guests} ท่าน ({inc.fields.tables || 1} โต๊ะ{inc.fields.zone ? ` · ${inc.fields.zone}` : ""})
                      </strong>
                    </div>
                  )}
                  <div className={styles.incInfoCell}>
                    <span className={styles.incInfoLabel}>มัดจำ / ขั้นต่ำ</span>
                    <strong>
                      {inc.fields.hasPreorder
                        ? `มัดจำ ฿${formatMoney(inc.fields.depositAmount)}${inc.fields.reference ? ` (${inc.fields.reference})` : ""}`
                        : `ชำระที่ร้าน (ขั้นต่ำ ฿${formatMoney(inc.fields.minSpend)})`}
                    </strong>
                  </div>
                  {inc.fields.special && (
                    <div className={styles.incInfoCell} style={{ gridColumn: "1 / -1" }}>
                      <span className={styles.incInfoLabel}>ความต้องการพิเศษ</span>
                      <strong>{inc.fields.special}</strong>
                    </div>
                  )}
                </div>
              ) : (
                <div className={styles.incInfoGrid}>
                  <div className={styles.incInfoCell}>
                    <span className={styles.incInfoLabel}>ห้องพัก</span>
                    <strong>{inc.room}</strong>
                  </div>
                  <div className={styles.incInfoCell}>
                    <span className={styles.incInfoLabel}>ชื่อผู้เข้าพัก</span>
                    <strong>{inc.ord.name || inc.guest || "-"}</strong>
                  </div>
                  {inc.ord.phone && (
                    <div className={styles.incInfoCell}>
                      <span className={styles.incInfoLabel}>เบอร์โทร</span>
                      <strong>{inc.ord.phone}</strong>
                    </div>
                  )}
                  <div className={styles.incInfoCell}>
                    <span className={styles.incInfoLabel}>ช่องทางชำระเงิน</span>
                    <strong>{inc.ord.payment || "-"}</strong>
                  </div>
                </div>
              )}

              {inc.ord.slip && (
                <div className={styles.incSlipBox}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                    <strong style={{ fontSize: 13 }}>🧾 สลิปการโอนเงินที่แนบมา</strong>
                    <a
                      href={inc.ord.slip}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`${styles.badge} ${styles.badgeSlip}`}
                    >
                      เปิดดูสลิปเต็มจอ ↗
                    </a>
                  </div>
                  {inc.previewUrl && (
                    <iframe className={styles.incSlipFrame} src={inc.previewUrl} title="พรีวิวสลิปโอนเงิน" loading="lazy" />
                  )}
                </div>
              )}

              <div className={styles.incItemsBox}>
                {inc.modalItems.length === 0 ? (
                  <div className={styles.itemRow} style={{ fontSize: 13, color: "#7c817f" }}>
                    {inc.isRes ? "จองโต๊ะอย่างเดียว — ไม่มีรายการอาหารล่วงหน้า" : "ไม่พบรายการ"}
                  </div>
                ) : (
                  inc.modalItems.map((it) => {
                    const p = splitItemName(it.name);
                    return (
                      <div key={it.index} className={styles.itemRow}>
                        <div>
                          <div className={styles.itemName}>
                            {p.main}
                            {p.english && <span className={styles.itemEn}>{p.english}</span>}
                          </div>
                          {p.note && <div className={styles.itemNote}>✎ {p.note}</div>}
                        </div>
                        {it.quantity && <span className={styles.qty}>×{it.quantity}</span>}
                      </div>
                    );
                  })
                )}
              </div>

              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
                <span style={{ fontSize: 13, color: "#7c817f" }}>
                  {inc.isRes && inc.fields && !inc.fields.hasPreorder
                    ? `ยอดขั้นต่ำที่ร้าน ฿${formatMoney(inc.fields.minSpend)}`
                    : "ยอดรวมออเดอร์"}
                </span>
                <span className={styles.price}>฿{formatMoney(inc.ord.price)}</span>
              </div>

              {inc.isRes ? (
                <div className={styles.incOpts}>
                  <div className={styles.incModeRow}>
                    <label className={styles.incModeOpt}>
                      <input
                        type="radio"
                        name="crm-inc-mode"
                        checked={incomingTargetMode === "Preparing"}
                        onChange={() => setIncomingTargetMode("Preparing")}
                      />
                      <span>🔥 ลงคิวครัวทำทันที (คิว R)</span>
                    </label>
                    <label className={styles.incModeOpt}>
                      <input
                        type="radio"
                        name="crm-inc-mode"
                        checked={incomingTargetMode === "Scheduled"}
                        onChange={() => setIncomingTargetMode("Scheduled")}
                      />
                      <span>🗓️ ลงคิวจองล่วงหน้า รอเวลานัด (คิว R)</span>
                    </label>
                  </div>
                  <div className={styles.fieldGroup}>
                    <label className={styles.fieldLabel}>ระบุเลขโต๊ะ (ไม่บังคับ)</label>
                    <input
                      type="text"
                      maxLength={20}
                      className={styles.fieldInput}
                      placeholder="เช่น T05"
                      value={incomingTable}
                      onChange={(e) => setIncomingTable(e.target.value)}
                    />
                  </div>
                  <div className={styles.fieldGroup}>
                    <label className={styles.fieldLabel}>หมายเหตุถึงครัว (ไม่บังคับ)</label>
                    <input
                      type="text"
                      maxLength={120}
                      className={styles.fieldInput}
                      placeholder="เช่น เตรียมอาหารก่อนถึงเวลา 15 นาที"
                      value={incomingNote}
                      onChange={(e) => setIncomingNote(e.target.value)}
                    />
                  </div>
                </div>
              ) : (
                <div className={styles.fieldGroup}>
                  <label className={styles.fieldLabel}>หมายเหตุถึงครัว (ไม่บังคับ)</label>
                  <input
                    type="text"
                    maxLength={120}
                    className={styles.fieldInput}
                    placeholder="บันทึกเพิ่มเติมก่อนลงคิว H"
                    value={incomingNote}
                    onChange={(e) => setIncomingNote(e.target.value)}
                  />
                </div>
              )}
            </div>

            <div className={styles.incFoot}>
              <button
                type="button"
                disabled={incomingBusy}
                className={styles.btnCancelTiny}
                title="ยกเลิก (ต้องระบุสาเหตุและรหัสหัวหน้างาน)"
                onClick={() => openSupervisorCancel(inc.ord)}
              >
                ยกเลิก
              </button>
              <div className={styles.incFootRight}>
                <button type="button" className={`${styles.btn} ${styles.btnPrint}`} onClick={minimizeIncomingModal}>
                  พับไว้ก่อน
                </button>
                {canTransition && (
                  <button
                    type="button"
                    disabled={incomingBusy}
                    className={styles.btnAcceptHero}
                    onClick={() => void handleAcceptIncoming(inc.ord)}
                  >
                    {incomingBusy
                      ? "กำลังยืนยันรับคิว…"
                      : `✓ ยืนยันรับคิว (คิว ${
                          inc.isRes ? "R" : inc.ord.source === "COOKIE" ? "C" : inc.ord.source === "HOTEL" ? "H" : inc.ord.source.slice(0, 1)
                        })`}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Supervisor Cancel Modal (ยกเลิกโดยหัวหน้างานรับทราบ) */}
      {supCancelOrder && (
        <div className={styles.modalBackdrop} onClick={closeSupervisorCancel}>
          <div className={styles.modalCard} style={{ maxWidth: 500 }} onClick={(e) => e.stopPropagation()}>
            <div className={styles.modalHead}>
              <div>
                <div style={{ fontSize: 11, fontWeight: 700, color: "#b5523b", letterSpacing: "0.06em" }}>
                  ต้องได้รับอนุมัติจากหัวหน้างาน
                </div>
                <h2 className={styles.modalTitle}>ยกเลิกออเดอร์ / การจองคิว</h2>
              </div>
              <button type="button" className={styles.toolBtn} onClick={closeSupervisorCancel}>
                ✕
              </button>
            </div>

            <div className={styles.modalBody}>
              <div className={styles.supSummary}>
                <div>
                  <strong>{supCancelOrder.source === "RESERVATION" ? "📅 จองโต๊ะ / คิว" : "🏨 ออเดอร์โรงแรม"}</strong> ·{" "}
                  {supCancelOrder.room || "-"}
                  {supCancelOrder.queueNo ? ` · คิว ${supCancelOrder.queueNo}` : ""}
                </div>
                {supCancelOrder.orderId && (
                  <div>
                    รหัส: <strong>{supCancelOrder.orderId}</strong>
                    {supCancelOrder.name ? ` · ${supCancelOrder.name}` : ""}
                  </div>
                )}
              </div>

              {supError && <div className={styles.alert} style={{ marginBottom: 0 }}>⚠️ {supError}</div>}

              <div className={styles.fieldGroup}>
                <label className={styles.fieldLabel}>สาเหตุการยกเลิก *</label>
                <select
                  className={styles.fieldInput}
                  value={supReason}
                  onChange={(e) => setSupReason(e.target.value)}
                >
                  <option value="">-- เลือกสาเหตุการยกเลิก --</option>
                  {supervisorReasons.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>

              <div className={styles.fieldGroup}>
                <label className={styles.fieldLabel}>รายละเอียดเพิ่มเติม (จำเป็นเมื่อเลือก &quot;อื่นๆ&quot;)</label>
                <input
                  type="text"
                  maxLength={200}
                  className={styles.fieldInput}
                  placeholder="ระบุรายละเอียดสาเหตุเพิ่มเติม…"
                  value={supReasonDetail}
                  onChange={(e) => setSupReasonDetail(e.target.value)}
                />
              </div>

              <div className={styles.fieldGroup}>
                <label className={styles.fieldLabel}>ชื่อหัวหน้างานที่รับทราบ *</label>
                <input
                  type="text"
                  maxLength={60}
                  className={styles.fieldInput}
                  placeholder="เช่น ผจก.แนน / หัวหน้ากะ"
                  value={supName}
                  onChange={(e) => setSupName(e.target.value)}
                />
              </div>

              <label className={styles.supAck}>
                <input
                  type="checkbox"
                  checked={supAck}
                  onChange={(e) => setSupAck(e.target.checked)}
                  style={{ marginTop: 2 }}
                />
                <span>หัวหน้างานรับทราบเหตุผลและอนุมัติการยกเลิกรายการนี้แล้ว</span>
              </label>

              <div className={styles.fieldGroup}>
                <label className={styles.fieldLabel}>รหัสหัวหน้างาน (กรอกใหม่ทุกครั้ง) *</label>
                <input
                  type="password"
                  autoComplete="off"
                  className={styles.fieldInput}
                  placeholder="กรอกรหัสหัวหน้างาน"
                  value={supCode}
                  onChange={(e) => setSupCode(e.target.value)}
                />
              </div>
            </div>

            <div className={styles.modalFoot}>
              <button type="button" className={`${styles.btn} ${styles.btnPrint}`} onClick={closeSupervisorCancel}>
                กลับ
              </button>
              <button
                type="button"
                disabled={supBusy}
                className={`${styles.btn} ${styles.btnCancel}`}
                style={{ background: "#b5523b", color: "#fff", borderColor: "#b5523b" }}
                onClick={() => void submitSupervisorCancel()}
              >
                {supBusy ? "กำลังตรวจสอบรหัสหัวหน้างาน…" : "ยืนยันยกเลิก (หัวหน้างาน)"}
              </button>
            </div>
          </div>
        </div>
      )}

      {intakeModal !== null && hotelIntake && (
        <HotelIntakeModal
          key={String(intakeModal)}
          opening={intakeModal}
          reasonOptions={hotelIntake.reasonOptions}
          onClose={closeIntakeModal}
          onSubmit={submitHotelIntake}
        />
      )}

      {toastMessage && <div className={styles.toast}>{toastMessage}</div>}

      {/* Daily Sales Closing Modal */}
      {dailyOpen && (
        <div className={styles.modalBackdrop} onClick={() => setDailyOpen(false)}>
          <div className={styles.modalCard} onClick={(e) => e.stopPropagation()}>
            <div className={styles.modalHead}>
              <div>
                <h2 className={styles.modalTitle}>ปิดรอบการขายประจำวัน · {currentBranchName}</h2>
                <p className={styles.modalSub}>
                  ประจำวันที่ {formatThaiDate(dailyDate)} {!canManage && "(โหมดดูรายงานอย่างเดียว)"}
                </p>
              </div>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <input
                  type="date"
                  value={dailyDate}
                  onChange={(e) => {
                    const next = e.target.value;
                    setDailyDate(next);
                    if (next) void loadDailySummary(next);
                  }}
                  className={styles.select}
                  style={{ minHeight: 34, fontSize: 12 }}
                />
                <button type="button" className={styles.toolBtn} onClick={() => setDailyOpen(false)}>
                  ✕
                </button>
              </div>
            </div>

            <div className={styles.modalBody}>
              {dailyError && <div className={styles.alert} style={{ marginBottom: 0 }}>⚠️ {dailyError}</div>}
              {dailyLoading && !dailySummary && <p style={{ textAlign: "center", padding: 20 }}>กำลังโหลดสรุปยอดขาย…</p>}
              {dailySummary && (
                <>
                  <span
                    className={`${styles.reportStatus} ${
                      dailySummary.closed ? styles.reportStatusClosed : styles.reportStatusOpen
                    }`}
                  >
                    {dailySummary.closed
                      ? `✓ ปิดรอบแล้ว${dailySummary.closedAt ? ` เวลา ${formatBangkokHm(dailySummary.closedAt)} น.` : ""}`
                      : "● ยังไม่ปิดรอบ (ยอดระหว่างวัน)"}
                  </span>

                  <div className={styles.kpiGrid}>
                    <div className={`${styles.kpi} ${styles.kpiTotal}`}>
                      <span className={styles.kpiLabel}>ยอดขายรวม (ออเดอร์ที่เสิร์ฟแล้ว)</span>
                      <span className={styles.kpiNum}>฿{formatMoney(dailySummary.totalSales)}</span>
                    </div>
                    <div className={styles.kpi}>
                      <span className={styles.kpiLabel}>ออเดอร์สำเร็จ</span>
                      <span className={styles.kpiNum}>{dailySummary.completedOrderCount}</span>
                    </div>
                    <div className={styles.kpi}>
                      <span className={styles.kpiLabel}>ออเดอร์ยกเลิก</span>
                      <span className={styles.kpiNum}>{dailySummary.cancelledOrderCount}</span>
                    </div>
                    <div className={styles.kpi}>
                      <span className={styles.kpiLabel}>ออเดอร์ค้าง</span>
                      <span className={styles.kpiNum} style={{ color: dailySummary.pendingOrderCount > 0 ? "#b5523b" : undefined }}>
                        {dailySummary.pendingOrderCount}
                      </span>
                    </div>
                    <div className={styles.kpi}>
                      <span className={styles.kpiLabel}>ไม่มีราคา</span>
                      <span className={styles.kpiNum} style={{ color: dailySummary.ordersWithoutAmount > 0 ? "#8a5e12" : undefined }}>
                        {dailySummary.ordersWithoutAmount}
                      </span>
                    </div>
                  </div>

                  <div>
                    <h3 style={{ margin: "0 0 6px", fontSize: 13, fontWeight: 600 }}>แยกตามช่องทางชำระเงิน</h3>
                    <table className={styles.reportTable}>
                      <tbody>
                        {Object.keys(dailySummary.paymentTotals || {}).length === 0 ? (
                          <tr>
                            <td colSpan={2} style={{ color: "#7c817f" }}>ยังไม่มียอดขาย</td>
                          </tr>
                        ) : (
                          Object.entries(dailySummary.paymentTotals).map(([method, amount]) => (
                            <tr key={method}>
                              <td>{method}</td>
                              <td style={{ fontWeight: 600 }}>฿{formatMoney(amount)}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>

                  <div>
                    <h3 style={{ margin: "0 0 6px", fontSize: 13, fontWeight: 600 }}>
                      รายการที่ถูกยกเลิกวันนี้ ({cancelledForDaily.length})
                    </h3>
                    <table className={styles.reportTable}>
                      <tbody>
                        {cancelledForDaily.length === 0 ? (
                          <tr>
                            <td colSpan={2} style={{ color: "#7c817f" }}>ไม่มีรายการยกเลิก</td>
                          </tr>
                        ) : (
                          cancelledForDaily.map((c, i) => (
                            <tr key={i}>
                              <td>
                                ห้อง {c.room} · {c.name}
                                {c.quantity ? ` ×${c.quantity}` : ""}
                              </td>
                              <td style={{ color: "#7c817f" }}>{c.reason || "-"}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>

                  {!dailySummary.closed && (dailySummary.pendingOrderCount > 0 || dailySummary.ordersWithoutAmount > 0) && (
                    <div className={`${styles.notice} ${styles.noticeBlock}`}>
                      {dailySummary.pendingOrderCount > 0 && (
                        <div>ยังมีออเดอร์ค้าง {dailySummary.pendingOrderCount} ออเดอร์ — กด &quot;เสิร์ฟแล้ว&quot; หรือยกเลิกให้ครบก่อนปิดรอบ</div>
                      )}
                      {dailySummary.ordersWithoutAmount > 0 && (
                        <div>มี {dailySummary.ordersWithoutAmount} ออเดอร์ที่ยังไม่มีราคา — แก้ราคาใน Sheets ก่อนปิดรอบ</div>
                      )}
                    </div>
                  )}

                  <div className={styles.notice}>
                    ยอดขายคิดจากราคาทั้งออเดอร์ที่เสิร์ฟแล้วใน Google Sheets
                    {dailySummary.closed ? "" : " · เมื่อปิดรอบแล้วระบบจะไม่รับออเดอร์ใหม่ของวันนี้"}
                  </div>
                </>
              )}
            </div>

            <div className={styles.modalFoot}>
              <button type="button" className={`${styles.btn} ${styles.btnPrint}`} onClick={() => void loadDailySummary(dailyDate)}>
                ↻ รีเฟรช
              </button>
              <button
                type="button"
                disabled={!dailySummary || dailyBusy}
                className={`${styles.btn} ${styles.btnPrint}`}
                onClick={() => dailySummary && triggerManualPrint({ kind: "daily", summary: dailySummary, branchCode })}
              >
                🖨 พิมพ์รายงาน
              </button>
              {canManage && (
                <button
                  type="button"
                  disabled={
                    !dailySummary ||
                    dailyBusy ||
                    dailySummary.closed ||
                    dailySummary.pendingOrderCount > 0 ||
                    dailySummary.ordersWithoutAmount > 0
                  }
                  className={`${styles.btn} ${styles.btnPrimary}`}
                  onClick={() => void confirmCloseDaily()}
                >
                  {dailyBusy ? "กำลังปิดรอบ…" : dailySummary?.closed ? "ปิดรอบแล้ว" : "ยืนยันปิดรอบ"}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Monthly Sales Closing Modal */}
      {monthlyOpen && (
        <div className={styles.modalBackdrop} onClick={() => setMonthlyOpen(false)}>
          <div className={styles.modalCard} onClick={(e) => e.stopPropagation()}>
            <div className={styles.modalHead}>
              <div>
                <h2 className={styles.modalTitle}>ปิดรอบรายเดือน · {currentBranchName}</h2>
                <p className={styles.modalSub}>
                  ยอดขายประจำเดือน {formatThaiMonth(monthlyYear, monthlyMonth)} {!canManage && "(โหมดดูรายงานอย่างเดียว)"}
                </p>
              </div>
              <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                <select
                  value={monthlyMonth}
                  onChange={(e) => {
                    const m = Number(e.target.value);
                    setMonthlyMonth(m);
                    void loadMonthlySummary(monthlyYear, m);
                  }}
                  className={styles.select}
                  style={{ minHeight: 34, fontSize: 12 }}
                >
                  {THAI_MONTHS.map((label, i) => (
                    <option key={label} value={i + 1}>{label}</option>
                  ))}
                </select>
                <select
                  value={monthlyYear}
                  onChange={(e) => {
                    const y = Number(e.target.value);
                    setMonthlyYear(y);
                    void loadMonthlySummary(y, monthlyMonth);
                  }}
                  className={styles.select}
                  style={{ minHeight: 34, fontSize: 12 }}
                >
                  {yearOptions.map((y) => (
                    <option key={y} value={y}>{y}</option>
                  ))}
                </select>
                <button type="button" className={styles.toolBtn} onClick={() => setMonthlyOpen(false)}>
                  ✕
                </button>
              </div>
            </div>

            <div className={styles.modalBody}>
              {monthlyError && <div className={styles.alert} style={{ marginBottom: 0 }}>⚠️ {monthlyError}</div>}
              {monthlyLoading && !monthlySummary && <p style={{ textAlign: "center", padding: 20 }}>กำลังโหลดสรุปยอดรายเดือน…</p>}
              {monthlySummary && (
                <>
                  <span
                    className={`${styles.reportStatus} ${
                      monthlySummary.closed ? styles.reportStatusClosed : styles.reportStatusOpen
                    }`}
                  >
                    {monthlySummary.closed
                      ? `✓ ปิดรอบรายเดือนแล้ว${monthlySummary.closedAt ? ` เวลา ${formatBangkokHm(monthlySummary.closedAt)} น.` : ""}`
                      : "⚠ ยังไม่ได้ปิดรอบเดือน"}
                  </span>

                  <div className={styles.kpiGrid}>
                    <div className={`${styles.kpi} ${styles.kpiTotal}`}>
                      <span className={styles.kpiLabel}>ยอดขายรวมเดือน (ออเดอร์สำเร็จ)</span>
                      <span className={styles.kpiNum}>฿{formatMoney(monthlySummary.totalSales)}</span>
                    </div>
                    <div className={styles.kpi}>
                      <span className={styles.kpiLabel}>ออเดอร์สำเร็จ</span>
                      <span className={styles.kpiNum}>{monthlySummary.completedOrderCount}</span>
                    </div>
                    <div className={styles.kpi}>
                      <span className={styles.kpiLabel}>ออเดอร์ยกเลิก</span>
                      <span className={styles.kpiNum}>{monthlySummary.cancelledOrderCount}</span>
                    </div>
                    <div className={styles.kpi}>
                      <span className={styles.kpiLabel}>ออเดอร์ค้าง</span>
                      <span className={styles.kpiNum} style={{ color: monthlySummary.pendingOrderCount > 0 ? "#b5523b" : undefined }}>
                        {monthlySummary.pendingOrderCount}
                      </span>
                    </div>
                    <div className={styles.kpi}>
                      <span className={styles.kpiLabel}>ไม่มีราคา</span>
                      <span className={styles.kpiNum} style={{ color: monthlySummary.ordersWithoutAmount > 0 ? "#8a5e12" : undefined }}>
                        {monthlySummary.ordersWithoutAmount}
                      </span>
                    </div>
                  </div>

                  <div>
                    <h3 style={{ margin: "0 0 6px", fontSize: 13, fontWeight: 600 }}>ยอดขายแยกรายวันในเดือน</h3>
                    <table className={styles.reportTable}>
                      <thead>
                        <tr>
                          <th>วันที่</th>
                          <th style={{ textAlign: "right" }}>ออเดอร์</th>
                          <th style={{ textAlign: "right" }}>ยอดขาย</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(monthlySummary.dailyBreakdown || []).length === 0 ? (
                          <tr>
                            <td colSpan={3} style={{ color: "#7c817f" }}>ไม่มียอดขายในเดือนนี้</td>
                          </tr>
                        ) : (
                          monthlySummary.dailyBreakdown.map((d) => (
                            <tr key={d.day}>
                              <td>วันที่ {d.day}</td>
                              <td style={{ textAlign: "right", color: "#7c817f" }}>{d.completed}</td>
                              <td style={{ fontWeight: 600 }}>฿{formatMoney(d.total)}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>

                  <div>
                    <h3 style={{ margin: "0 0 6px", fontSize: 13, fontWeight: 600 }}>ช่องทางการชำระเงิน</h3>
                    <table className={styles.reportTable}>
                      <tbody>
                        {Object.keys(monthlySummary.paymentTotals || {}).length === 0 ? (
                          <tr>
                            <td colSpan={2} style={{ color: "#7c817f" }}>ไม่มียอดขายผ่านช่องทางใด</td>
                          </tr>
                        ) : (
                          Object.entries(monthlySummary.paymentTotals).map(([method, amount]) => (
                            <tr key={method}>
                              <td>{method}</td>
                              <td style={{ fontWeight: 600 }}>฿{formatMoney(amount)}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>

                  <div>
                    <h3 style={{ margin: "0 0 6px", fontSize: 13, fontWeight: 600 }}>
                      รายการยกเลิกในเดือน ({cancelledForMonthly.length})
                    </h3>
                    <table className={styles.reportTable}>
                      <tbody>
                        {cancelledForMonthly.length === 0 ? (
                          <tr>
                            <td colSpan={2} style={{ color: "#7c817f" }}>ไม่มีรายการยกเลิก</td>
                          </tr>
                        ) : (
                          cancelledForMonthly.map((c, i) => (
                            <tr key={i}>
                              <td>
                                ห้อง {c.room} · {c.name}
                                {c.quantity ? ` ×${c.quantity}` : ""}
                              </td>
                              <td style={{ color: "#7c817f" }}>{c.reason || "-"}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>

                  {!monthlySummary.closed && (monthlySummary.pendingOrderCount > 0 || monthlySummary.ordersWithoutAmount > 0) && (
                    <div className={`${styles.notice} ${styles.noticeBlock}`}>
                      {monthlySummary.pendingOrderCount > 0 && (
                        <div>มียอดค้าง {monthlySummary.pendingOrderCount} ออเดอร์ — ดำเนินการเสิร์ฟหรือยกเลิกให้ครบก่อนปิดรอบเดือน</div>
                      )}
                      {monthlySummary.ordersWithoutAmount > 0 && (
                        <div>มี {monthlySummary.ordersWithoutAmount} ออเดอร์ไม่มีราคา — แก้ไขราคาใน Sheets ก่อนปิดรอบเดือน</div>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>

            <div className={styles.modalFoot}>
              <button
                type="button"
                className={`${styles.btn} ${styles.btnPrint}`}
                onClick={() => void loadMonthlySummary(monthlyYear, monthlyMonth)}
              >
                ↻ รีเฟรช
              </button>
              <button
                type="button"
                disabled={!monthlySummary || monthlyBusy}
                className={`${styles.btn} ${styles.btnPrint}`}
                onClick={() =>
                  monthlySummary && triggerManualPrint({ kind: "monthly", summary: monthlySummary, branchCode })
                }
              >
                🖨 พิมพ์รายงานเดือน
              </button>
              {canManage && (
                <button
                  type="button"
                  disabled={
                    !monthlySummary ||
                    monthlyBusy ||
                    monthlySummary.closed ||
                    monthlySummary.pendingOrderCount > 0 ||
                    monthlySummary.ordersWithoutAmount > 0
                  }
                  className={`${styles.btn} ${styles.btnPrimary}`}
                  onClick={() => void confirmCloseMonthly()}
                >
                  {monthlyBusy ? "กำลังปิดรอบเดือน…" : monthlySummary?.closed ? "ปิดรอบแล้ว" : "ยืนยันปิดรอบเดือน"}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Print-only 80mm Ticket / Sales Report */}
      {printJob && (
        <div className={styles.printOnlyTicket}>
          {printJob.kind === "unified" && (
            <>
              <h3 style={{ margin: "0 0 6px" }}>MANA KDS · {printJob.event.branchCode}</h3>
              <div>ประเภท: {EVENT_TYPE_LABEL[printJob.event.eventType]}</div>
              <div>
                ลูกค้า: {printJob.event.displayName}
                {printJob.event.room ? ` (ห้อง ${printJob.event.room})` : ""}
              </div>
              {printJob.event.externalId && <div>รหัส: {printJob.event.externalId}</div>}
              {printJob.event.pickupDate && (
                <div>
                  วันที่: {printJob.event.pickupDate} {printJob.event.pickupSlot || ""}
                </div>
              )}
              <hr />
              {printJob.event.items.map((item, idx) => (
                <div key={idx} style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                  <span>
                    {item.name}
                    {item.note ? ` (${item.note})` : ""}
                  </span>
                  <strong>×{item.quantity ?? 1}</strong>
                </div>
              ))}
              <hr />
              <div style={{ fontSize: 11 }}>พิมพ์เมื่อ: {new Date().toLocaleString("th-TH")}</div>
            </>
          )}

          {printJob.kind === "legacy" && (() => {
            const ord = printJob.order;
            const isRes = ord.source === "RESERVATION";
            const fields = isRes ? extractBookingDisplayFields(ord) : null;
            const printItems = legacyDisplayItems(ord).filter(
              (it) => !it.cancelled && (!isRes || !isReservationSummaryItemName(it.name)),
            );
            if (isRes && fields) {
              return (
                <>
                  <h3 style={{ margin: "0 0 4px", textAlign: "center" }}>ใบคิวจองโต๊ะ (BAR STATION)</h3>
                  {ord.queueNo && (
                    <div style={{ textAlign: "center", fontSize: 18, fontWeight: 700, marginBottom: 6 }}>
                      QUEUE {ord.queueNo}
                    </div>
                  )}
                  <div>
                    รหัสจอง: <strong>{ord.room || ord.orderId || "-"}</strong>
                    {fields.assignedTable ? ` · โต๊ะ ${fields.assignedTable}` : ""}
                  </div>
                  <div>
                    1. ชื่อ: <strong>{fields.guestName}</strong>
                  </div>
                  <div>
                    2. เบอร์โทร: <strong>{fields.phone}</strong>
                  </div>
                  <div>
                    3. วันที่/เวลา: <strong>{fields.dateTime}</strong>
                  </div>
                  <div>
                    4. การสั่งล่วงหน้า: <strong>{fields.preorderLabel}</strong>
                  </div>
                  {fields.guests && (
                    <div>
                      จำนวน: {fields.guests} ท่าน ({fields.tables || 1} โต๊ะ{fields.zone ? ` · ${fields.zone}` : ""})
                    </div>
                  )}
                  {fields.special && <div>พิเศษ: {fields.special}</div>}
                  <hr />
                  {printItems.length === 0 ? (
                    <div style={{ fontSize: 12 }}>จองโต๊ะอย่างเดียว (ไม่มีรายการอาหารล่วงหน้า)</div>
                  ) : (
                    printItems.map((it, idx) => (
                      <div key={idx} style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                        <span>{it.name}</span>
                        {it.quantity && <strong>×{it.quantity}</strong>}
                      </div>
                    ))
                  )}
                  <hr />
                  <div style={{ textAlign: "center", fontSize: 11 }}>ใบคิวออกที่ Bar Station</div>
                </>
              );
            }
            return (
              <>
                <h3 style={{ margin: "0 0 6px", textAlign: "center" }}>
                  BAR ORDER COPY{ord.queueNo ? ` · ${ord.queueNo}` : ""}
                </h3>
                {ord.queueNo && (
                  <div>
                    คิว: <strong>{ord.queueNo} (โรงแรม)</strong>
                  </div>
                )}
                <div>ห้อง/โต๊ะ: <strong>{ord.room || "ไม่ระบุ"}</strong></div>
                {ord.orderId && <div>ออเดอร์: <strong>{ord.orderId}</strong></div>}
                <div>เวลา: {ord.timestamp || ord.time || "-"}</div>
                {ord.name && <div>ชื่อ: {ord.name}</div>}
                <hr />
                {printItems.map((it, idx) => (
                  <div key={idx} style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                    <span>{it.name}</span>
                    {it.quantity && <strong>×{it.quantity}</strong>}
                  </div>
                ))}
                <hr />
                <div style={{ textAlign: "center", fontSize: 11 }}>สำเนาสำหรับ Bar</div>
              </>
            );
          })()}

          {printJob.kind === "daily" && (
            <>
              <h3 style={{ margin: "0 0 4px", textAlign: "center" }}>SALES CLOSING REPORT</h3>
              <div style={{ textAlign: "center", marginBottom: 8 }}>สรุปยอดขายประจำวัน · {printJob.branchCode}</div>
              <div>วันที่: <strong>{printJob.summary.date}</strong></div>
              <div>สถานะ: <strong>{printJob.summary.closed ? `ปิดรอบแล้ว ${formatBangkokHm(printJob.summary.closedAt)}` : "ยังไม่ปิดรอบ"}</strong></div>
              <hr />
              <div><strong>ยอดขายรวม: ฿{formatMoney(printJob.summary.totalSales)}</strong></div>
              <div>ออเดอร์สำเร็จ: {printJob.summary.completedOrderCount}</div>
              <div>ออเดอร์ยกเลิก: {printJob.summary.cancelledOrderCount}</div>
              <div>ออเดอร์ค้าง: {printJob.summary.pendingOrderCount}</div>
              <hr />
              {Object.entries(printJob.summary.paymentTotals || {}).map(([k, v]) => (
                <div key={k} style={{ display: "flex", justifyContent: "space-between" }}>
                  <span>{k}</span>
                  <span>฿{formatMoney(v)}</span>
                </div>
              ))}
              <hr />
              <div style={{ marginTop: 12 }}>ลงชื่อผู้ปิดรอบ ____________________</div>
            </>
          )}

          {printJob.kind === "monthly" && (
            <>
              <h3 style={{ margin: "0 0 4px", textAlign: "center" }}>MONTHLY SALES REPORT</h3>
              <div style={{ textAlign: "center", marginBottom: 8 }}>รายงานยอดขายรายเดือน · {printJob.branchCode}</div>
              <div>เดือน: <strong>{formatThaiMonth(printJob.summary.year, printJob.summary.month)}</strong></div>
              <div>สถานะ: <strong>{printJob.summary.closed ? `ปิดรอบแล้ว ${formatBangkokHm(printJob.summary.closedAt)}` : "ยังไม่ปิดรอบ"}</strong></div>
              <hr />
              <div><strong>ยอดขายรวม: ฿{formatMoney(printJob.summary.totalSales)}</strong></div>
              <div>ออเดอร์สำเร็จ: {printJob.summary.completedOrderCount}</div>
              <div>ออเดอร์ยกเลิก: {printJob.summary.cancelledOrderCount}</div>
              <hr />
              {(printJob.summary.dailyBreakdown || []).map((d) => (
                <div key={d.day} style={{ display: "flex", justifyContent: "space-between" }}>
                  <span>วันที่ {d.day} ({d.completed})</span>
                  <span>฿{formatMoney(d.total)}</span>
                </div>
              ))}
              <hr />
              {Object.entries(printJob.summary.paymentTotals || {}).map(([k, v]) => (
                <div key={k} style={{ display: "flex", justifyContent: "space-between" }}>
                  <span>{k}</span>
                  <span>฿{formatMoney(v)}</span>
                </div>
              ))}
              <hr />
              <div style={{ marginTop: 12 }}>ผู้ปิดรอบ ____________________</div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
