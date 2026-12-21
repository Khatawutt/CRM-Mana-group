"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LegacyKdsOrder } from "@/lib/kds-legacy";
import { computeKdsTiming, formatScheduledLabel } from "@/lib/kds-timing";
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
  hasServerToken: boolean;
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

const POLL_INTERVAL_MS = 8_000;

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
  const [hasServerToken, setHasServerToken] = useState(false);
  const [typeFilter, setTypeFilter] = useState<"all" | "legacy" | KdsEvent["eventType"]>("all");
  const [statusFilter, setStatusFilter] = useState<"active" | "all" | KdsEvent["status"]>("active");
  const [isOffline, setIsOffline] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [printJob, setPrintJob] = useState<PrintJob | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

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

  const playChime = useCallback(() => {
    try {
      const Ctx =
        window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      if (!audioCtxRef.current) audioCtxRef.current = new Ctx();
      const ctx = audioCtxRef.current;
      if (ctx.state === "suspended") void ctx.resume();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(587.33, ctx.currentTime);
      osc.frequency.setValueAtTime(880, ctx.currentTime + 0.14);
      gain.gain.setValueAtTime(0.16, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.6);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.6);
    } catch {
      // Best effort audio
    }
  }, []);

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
    async (cursor?: string) => {
      const queueParams = new URLSearchParams({ branchCode, limit: "50" });
      if (cursor) queueParams.set("cursor", cursor);

      try {
        const [queueRes, legacyRes] = await Promise.all([
          fetch(`/api/kds/queue?${queueParams.toString()}`, { cache: "no-store" }),
          cursor ? Promise.resolve(null) : fetch(`/api/kds/legacy/orders?branchCode=${encodeURIComponent(branchCode)}`, { cache: "no-store" }),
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
            setHasServerToken(Boolean(legacyData.hasServerToken));
            newLegacy = Array.isArray(legacyData.orders) ? legacyData.orders : [];
            setLegacyOrders(newLegacy);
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
              currentKeys.add(`l:${o.orderId || o.rowIndex || o.room}`);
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
    [branchCode, playChime, soundEnabled],
  );

  const handleBranchChange = (nextCode: string) => {
    setBranchCode(nextCode);
    setLegacyOrders([]);
    setDailySummary(null);
    setMonthlySummary(null);
    setErrorMessage(null);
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
    const tick = setInterval(() => setNowMs(Date.now()), 15_000);
    return () => {
      clearTimeout(initial);
      clearInterval(poll);
      clearInterval(tick);
    };
  }, [fetchAllQueues]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setDailyOpen(false);
        setMonthlyOpen(false);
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
        | { action: "updateStatus"; status: "Completed" | "Cancelled"; reason?: string }
        | { action: "cancelItem"; rowIndex: number },
    ) => {
      if (!canTransition) return;
      const actionToken = promptActionTokenIfNeeded();
      if (!hasServerToken && !actionToken) return;

      const key = `l:${order.orderId || order.rowIndex || order.room}`;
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

  const visibleUnifiedEvents = useMemo(() => {
    if (typeFilter === "legacy") return [];
    return events.filter((event) => {
      if (typeFilter !== "all" && event.eventType !== typeFilter) return false;
      if (statusFilter === "active") return event.status !== "done" && event.status !== "cancelled";
      if (statusFilter !== "all") return event.status === statusFilter;
      return true;
    });
  }, [events, statusFilter, typeFilter]);

  const showLegacyOrders = typeFilter === "all" || typeFilter === "legacy" || typeFilter === "hotel_order";

  const stats = useMemo(() => {
    const activeUnified = events.filter((e) => e.status !== "done" && e.status !== "cancelled");
    const lateUnified = activeUnified.filter((e) => {
      const timing = computeKdsTiming(e, nowMs);
      return timing.phase === "running" && timing.level === "late";
    }).length;
    const lateLegacy = pendingLegacyOrders.filter((o) => {
      const mins = elapsedMinutesFromDate(parseLegacyTime(o.timestamp || o.time), nowMs);
      return mins != null && mins >= 20;
    }).length;
    const scheduledUnified = activeUnified.filter((e) => computeKdsTiming(e, nowMs).phase === "scheduled").length;
    return {
      pendingTotal: activeUnified.length - scheduledUnified + pendingLegacyOrders.length,
      scheduledTotal: scheduledUnified,
      lateTotal: lateUnified + lateLegacy,
    };
  }, [events, nowMs, pendingLegacyOrders]);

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

      {/* Filter Pills */}
      <div className={styles.filters}>
        {([
          ["all", "ทุกช่องทาง"],
          ["legacy", `In-Room (Sheets เดิม · ${pendingLegacyOrders.length})`],
          ["booking", "จองโต๊ะ (Pre-order)"],
          ["cookie_order", "ออเดอร์คุกกี้"],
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

        {typeFilter !== "legacy" && (
          <>
            <span style={{ width: 6 }} />
            {([
              ["active", "คิวค้าง"],
              ["new", "ใหม่"],
              ["acknowledged", "รับทราบแล้ว"],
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
          </>
        )}
      </div>

      {/* Legacy Google Sheets In-Room Dining Orders */}
      {showLegacyOrders && pendingLegacyOrders.length > 0 && (
        <section>
          <h2 className={styles.sectionHeading}>
            🍽 ออเดอร์ In-Room Dining จาก Sheets ({pendingLegacyOrders.length})
          </h2>
          <div className={styles.grid}>
            {pendingLegacyOrders.map((order, idx) => {
              const key = `l:${order.orderId || order.rowIndex || order.room || idx}`;
              const busy = busyKey === key;
              const { room, guest } = splitRoom(order.room);
              const guestDisplay = order.name || guest;
              const placed = parseLegacyTime(order.timestamp || order.time);
              const mins = elapsedMinutesFromDate(placed, nowMs);
              const level = mins != null && mins >= 20 ? "late" : mins != null && mins >= 10 ? "warn" : "ok";
              const items = legacyDisplayItems(order);

              return (
                <article
                  key={key}
                  className={`${styles.card} ${level === "late" ? styles.cardLate : level === "warn" ? styles.cardWarn : ""}`}
                >
                  <div className={styles.cardHead}>
                    <div style={{ minWidth: 0 }}>
                      <div className={styles.badgeRow}>
                        <span className={`${styles.badge} ${styles.badgeHotel}`}>In-Room (Sheets)</span>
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
                        {!order.slip && /restaurant/i.test(order.payment) && (
                          <span className={`${styles.badge} ${styles.badgeBooking}`}>💵 ชำระที่ร้าน</span>
                        )}
                      </div>
                      <h3 className={styles.roomBig}>{room}</h3>
                      <div className={styles.meta}>
                        <span>สั่งเวลา {order.time || order.timestamp || "-"}</span>
                        {order.orderId && <span>#{order.orderId}</span>}
                        {guestDisplay && <span>คุณ {guestDisplay}</span>}
                      </div>
                    </div>
                    {mins != null && (
                      <span
                        className={`${styles.timer} ${
                          level === "late" ? styles.timerLate : level === "warn" ? styles.timerWarn : ""
                        }`}
                      >
                        {mins} นาที
                      </span>
                    )}
                  </div>

                  <div className={styles.items}>
                    {items.length === 0 ? (
                      <div className={styles.itemRow}>ไม่พบรายการ</div>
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
                      {canManage && (
                        <button
                          type="button"
                          disabled={busy}
                          className={`${styles.btn} ${styles.btnCancel}`}
                          onClick={() => {
                            if (window.confirm(`ยืนยันยกเลิกออเดอร์ห้อง ${room} ทั้งออเดอร์หรือไม่?`)) {
                              void handleLegacyAction(order, {
                                action: "updateStatus",
                                status: "Cancelled",
                                reason: order.cancelReasonOptions[0] || "ลูกค้าไม่เอาแล้ว",
                              });
                            }
                          }}
                        >
                          ยกเลิก
                        </button>
                      )}
                      <button
                        type="button"
                        className={`${styles.btn} ${styles.btnPrint}`}
                        onClick={() => triggerManualPrint({ kind: "legacy", order })}
                      >
                        🖨 พิมพ์ Bar
                      </button>
                      {canTransition && (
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
            })}
          </div>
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
                    <div>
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
      {visibleUnifiedEvents.length === 0 && (!showLegacyOrders || pendingLegacyOrders.length === 0) && (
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

          {printJob.kind === "legacy" && (
            <>
              <h3 style={{ margin: "0 0 6px", textAlign: "center" }}>BAR ORDER COPY</h3>
              <div>ห้อง/โต๊ะ: <strong>{printJob.order.room || "ไม่ระบุ"}</strong></div>
              {printJob.order.orderId && <div>ออเดอร์: <strong>{printJob.order.orderId}</strong></div>}
              <div>เวลา: {printJob.order.timestamp || printJob.order.time || "-"}</div>
              {printJob.order.name && <div>ชื่อ: {printJob.order.name}</div>}
              <hr />
              {legacyDisplayItems(printJob.order)
                .filter((it) => !it.cancelled)
                .map((it, idx) => (
                  <div key={idx} style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                    <span>{it.name}</span>
                    {it.quantity && <strong>×{it.quantity}</strong>}
                  </div>
                ))}
              <hr />
              <div style={{ textAlign: "center", fontSize: 11 }}>สำเนาสำหรับ Bar</div>
            </>
          )}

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
