"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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

const POLL_INTERVAL_MS = 10_000;

function formatElapsedMinutes(iso: string, nowMs: number): number {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return 0;
  return Math.max(0, Math.floor((nowMs - ts) / 60_000));
}

function formatClockTime(date: Date): string {
  return date.toLocaleTimeString("th-TH", { hour12: false });
}

export function KdsBoard({
  branches,
  initialBranchCode,
  canTransition,
}: {
  branches: KdsBranchOption[];
  initialBranchCode: string;
  canTransition: boolean;
}) {
  const [branchCode, setBranchCode] = useState(initialBranchCode);
  const [events, setEvents] = useState<KdsEvent[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<"all" | KdsEvent["eventType"]>("all");
  const [statusFilter, setStatusFilter] = useState<"active" | "all" | KdsEvent["status"]>("active");
  const [isOffline, setIsOffline] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [printTicket, setPrintTicket] = useState<KdsEvent | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const csrfRef = useRef<{ token: string; expiresAt: number } | null>(null);
  const seenIdsRef = useRef<Set<number>>(new Set());
  const audioCtxRef = useRef<AudioContext | null>(null);

  const playChime = useCallback(() => {
    try {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      if (!audioCtxRef.current) audioCtxRef.current = new Ctx();
      const ctx = audioCtxRef.current;
      if (ctx.state === "suspended") void ctx.resume();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(880, ctx.currentTime);
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.35);
    } catch {
      // Audio is best-effort only.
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

  const fetchQueue = useCallback(async (cursor?: string) => {
    const params = new URLSearchParams({ branchCode, limit: "50" });
    if (cursor) params.set("cursor", cursor);
    try {
      const res = await fetch(`/api/kds/queue?${params.toString()}`, { cache: "no-store" });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        setIsOffline(true);
        setErrorMessage(err.error || `โหลดคิวไม่สำเร็จ (HTTP ${res.status})`);
        return;
      }
      const data = (await res.json()) as QueueResponse;
      setIsOffline(false);
      setErrorMessage(null);
      setLastSyncedAt(new Date());
      setNextCursor(data.nextCursor);

      if (cursor) {
        setEvents((prev) => {
          const map = new Map(prev.map((item) => [item.id, item]));
          for (const item of data.items) map.set(item.id, item);
          return Array.from(map.values()).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
        });
      } else {
        const prevSeen = seenIdsRef.current;
        const hasNewActive = prevSeen.size > 0 && data.items.some((item) => !prevSeen.has(item.id) && item.status === "new");
        for (const item of data.items) prevSeen.add(item.id);
        setEvents(data.items);
        if (hasNewActive && soundEnabled) playChime();
      }
    } catch {
      setIsOffline(true);
      setErrorMessage("ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้ กำลังแสดงข้อมูลล่าสุดที่อ่านสำเร็จ");
    }
  }, [branchCode, playChime, soundEnabled]);

  useEffect(() => {
    seenIdsRef.current = new Set();
    void fetchQueue();
    const poll = setInterval(() => {
      void fetchQueue();
    }, POLL_INTERVAL_MS);
    const tick = setInterval(() => {
      setNowMs(Date.now());
    }, 30_000);
    return () => {
      clearInterval(poll);
      clearInterval(tick);
    };
  }, [fetchQueue]);

  const handleTransition = useCallback(async (event: KdsEvent, action: "acknowledge" | "done" | "cancel") => {
    if (!canTransition) return;
    if (action === "cancel" && !window.confirm(`ยืนยันยกเลิกคิวของ "${event.displayName}" หรือไม่?`)) return;
    setBusyId(event.id);
    setErrorMessage(null);
    try {
      const token = await ensureCsrfToken();
      const res = await fetch(`/api/kds/queue/${event.id}`, {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          "x-csrf-token": token,
        },
        body: JSON.stringify({ action, expectedStatus: event.status }),
      });
      if (res.status === 409) {
        setErrorMessage("สถานะคิวถูกเปลี่ยนโดยเครื่องอื่นแล้ว กำลังซิงก์ข้อมูลล่าสุด...");
        await fetchQueue();
        return;
      }
      if (res.status === 403) {
        csrfRef.current = null;
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setErrorMessage(body.error || "ไม่มีสิทธิ์เปลี่ยนสถานะคิวนี้");
        return;
      }
      if (!res.ok) {
        setErrorMessage(`เปลี่ยนสถานะไม่สำเร็จ (HTTP ${res.status}) กรุณาลองใหม่`);
        return;
      }
      const data = (await res.json()) as { event: KdsEvent };
      setEvents((prev) => prev.map((item) => (item.id === event.id ? data.event : item)));
    } catch {
      setIsOffline(true);
      setErrorMessage("เชื่อมต่อไม่ได้ ยังไม่ได้บันทึกการเปลี่ยนสถานะ กรุณาลองใหม่");
    } finally {
      setBusyId(null);
    }
  }, [canTransition, ensureCsrfToken, fetchQueue]);

  const handleManualPrint = useCallback((event: KdsEvent) => {
    setPrintTicket(event);
    setTimeout(() => {
      window.print();
    }, 50);
  }, []);

  const visibleEvents = useMemo(() => {
    return events.filter((event) => {
      if (typeFilter !== "all" && event.eventType !== typeFilter) return false;
      if (statusFilter === "active") return event.status !== "done" && event.status !== "cancelled";
      if (statusFilter !== "all") return event.status === statusFilter;
      return true;
    });
  }, [events, statusFilter, typeFilter]);

  const summary = useMemo(() => {
    const active = events.filter((e) => e.status !== "done" && e.status !== "cancelled");
    const late = active.filter((e) => formatElapsedMinutes(e.requestedAt, nowMs) >= 20);
    const fresh = active.filter((e) => e.status === "new");
    const done = events.filter((e) => e.status === "done");
    return { active: active.length, fresh: fresh.length, late: late.length, done: done.length };
  }, [events, nowMs]);

  return (
    <div className={styles.root}>
      <header className={styles.topbar}>
        <div className={styles.titleGroup}>
          <h1 className={styles.title}>MANA Unified KDS Queue</h1>
          <p className={styles.sub}>
            รวมคิว Booking Pre-order · Cookie Orders · In-Room Dining
            {!canTransition && " (โหมดดูอย่างเดียว)"}
          </p>
        </div>
        <div className={styles.controls}>
          {branches.length > 1 && (
            <select
              className={styles.select}
              value={branchCode}
              onChange={(e) => setBranchCode(e.target.value)}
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
            {soundEnabled ? "เสียงเตือน: เปิด" : "เสียงเตือน: ปิด"}
          </button>
          <button type="button" className={styles.toolBtn} onClick={() => void fetchQueue()}>
            รีเฟรช
          </button>
          <span className={`${styles.statusDot} ${isOffline ? styles.statusDotOffline : ""}`}>
            <span className={`${styles.dot} ${isOffline ? styles.dotOffline : ""}`} />
            {isOffline ? "Offline" : "Live"}
            {lastSyncedAt ? ` · ${formatClockTime(lastSyncedAt)}` : ""}
          </span>
        </div>
      </header>

      {errorMessage && <div className={styles.alert}>{errorMessage}</div>}

      <section className={styles.stats}>
        <div className={styles.statCard}>
          <div className={styles.statValue}>{summary.active}</div>
          <div className={styles.statLabel}>กำลังดำเนินการ</div>
        </div>
        <div className={styles.statCard}>
          <div className={styles.statValue}>{summary.fresh}</div>
          <div className={styles.statLabel}>คิวใหม่</div>
        </div>
        <div className={`${styles.statCard} ${summary.late > 0 ? styles.statLate : ""}`}>
          <div className={styles.statValue}>{summary.late}</div>
          <div className={styles.statLabel}>รอนาน (&ge;20 นาที)</div>
        </div>
        <div className={styles.statCard}>
          <div className={styles.statValue}>{summary.done}</div>
          <div className={styles.statLabel}>เสร็จแล้ว</div>
        </div>
      </section>

      <div className={styles.filters}>
        {(["all", "booking", "cookie_order", "hotel_order"] as const).map((key) => (
          <button
            key={key}
            type="button"
            className={`${styles.pill} ${typeFilter === key ? styles.pillActive : ""}`}
            onClick={() => setTypeFilter(key)}
          >
            {key === "all" ? "ทุกประเภท" : EVENT_TYPE_LABEL[key]}
          </button>
        ))}
        <span style={{ width: 10 }} />
        {([
          ["active", "ที่ต้องทำ"],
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
      </div>

      {visibleEvents.length === 0 ? (
        <div className={styles.empty}>ยังไม่มีคิวที่ตรงกับตัวกรองในสาขา {branchCode}</div>
      ) : (
        <div className={styles.grid}>
          {visibleEvents.map((event) => {
            const elapsed = formatElapsedMinutes(event.requestedAt, nowMs);
            const isFinished = event.status === "done" || event.status === "cancelled";
            const levelClass = isFinished
              ? styles.cardDone
              : elapsed >= 20
                ? styles.cardLate
                : elapsed >= 10
                  ? styles.cardWarn
                  : "";
            const timerClass = elapsed >= 20 ? styles.timerLate : elapsed >= 10 ? styles.timerWarn : "";
            const typeBadgeClass = event.eventType === "booking"
              ? styles.badgeBooking
              : event.eventType === "cookie_order"
                ? styles.badgeCookie
                : styles.badgeHotel;

            return (
              <article key={event.id} className={`${styles.card} ${levelClass}`}>
                <div className={styles.cardHead}>
                  <div>
                    <div className={styles.badgeRow}>
                      <span className={`${styles.badge} ${typeBadgeClass}`}>
                        {EVENT_TYPE_LABEL[event.eventType]}
                      </span>
                      <span className={`${styles.badge} ${styles.badgeStatus}`}>
                        {STATUS_LABEL[event.status]}
                      </span>
                    </div>
                    <h2 className={styles.guestName}>
                      {event.room ? `ห้อง ${event.room} · ` : ""}
                      {event.displayName}
                    </h2>
                    <div className={styles.meta}>
                      {event.externalId && <span>#{event.externalId}</span>}
                      {event.partySize && <span>{event.partySize} ท่าน</span>}
                      {event.pickupDate && <span>รับ {event.pickupDate}</span>}
                      {event.pickupSlot && <span>{event.pickupSlot}</span>}
                    </div>
                  </div>
                  {!isFinished && (
                    <span className={`${styles.timer} ${timerClass}`}>{elapsed} นาที</span>
                  )}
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
                  <button
                    type="button"
                    className={`${styles.btn} ${styles.btnPrint}`}
                    onClick={() => handleManualPrint(event)}
                  >
                    พิมพ์ใบงาน
                  </button>
                  {canTransition && event.status === "new" && (
                    <button
                      type="button"
                      disabled={busyId === event.id}
                      className={`${styles.btn} ${styles.btnPrimary}`}
                      onClick={() => void handleTransition(event, "acknowledge")}
                    >
                      รับทราบคิว
                    </button>
                  )}
                  {canTransition && (event.status === "acknowledged" || event.status === "ready") && (
                    <button
                      type="button"
                      disabled={busyId === event.id}
                      className={`${styles.btn} ${styles.btnPrimary}`}
                      onClick={() => void handleTransition(event, "done")}
                    >
                      เสร็จสิ้น
                    </button>
                  )}
                  {canTransition && !isFinished && (
                    <button
                      type="button"
                      disabled={busyId === event.id}
                      className={`${styles.btn} ${styles.btnCancel}`}
                      onClick={() => void handleTransition(event, "cancel")}
                    >
                      ยกเลิก
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {nextCursor && (
        <div className={styles.loadMoreWrap}>
          <button type="button" className={styles.toolBtn} onClick={() => void fetchQueue(nextCursor)}>
            โหลดคิวเพิ่มเติม
          </button>
        </div>
      )}

      {printTicket && (
        <div className={styles.printOnlyTicket}>
          <h3 style={{ margin: "0 0 6px" }}>MANA KDS · {printTicket.branchCode}</h3>
          <div>ประเภท: {EVENT_TYPE_LABEL[printTicket.eventType]}</div>
          <div>ลูกค้า: {printTicket.displayName}{printTicket.room ? ` (ห้อง ${printTicket.room})` : ""}</div>
          {printTicket.externalId && <div>รหัส: {printTicket.externalId}</div>}
          {printTicket.pickupDate && <div>วันที่: {printTicket.pickupDate} {printTicket.pickupSlot || ""}</div>}
          <hr />
          {printTicket.items.map((item, idx) => (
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
        </div>
      )}
    </div>
  );
}
