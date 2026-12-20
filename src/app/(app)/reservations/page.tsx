import Link from "next/link";
import { and, asc, desc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  branches,
  customers,
  DEPOSIT_STATUSES,
  kdsQueueEvents,
  memberships,
  membershipTiers,
  RESERVATION_STATUSES,
  reservations,
  transactions,
  type KdsQueueStatus,
  type ReservationStatus,
} from "@/db/schema";
import { requirePagePermission } from "@/lib/session";
import { can } from "@/lib/permissions";
import { displayPhone, formatDateTime, maskPhone } from "@/lib/format";
import { RESERVATION_STATUS_LABEL } from "@/lib/spec-modules";
import {
  bangkokDayRange,
  COMMON_TIME_SLOTS,
  DEPOSIT_STATUS_LABEL,
  hasNoShowWarning,
  KDS_STATUS_LABEL,
} from "@/lib/reservations";
import { CreateReservationForm } from "./forms";
import {
  notifyKitchenStartAction,
  sendReservationLineNotificationAction,
  updateReservationDetailsAction,
  updateReservationStatusAction,
} from "./actions";

const STATUS_STYLE: Record<string, string> = {
  pending: "bg-amber-100 text-amber-900",
  confirmed: "bg-emerald-50 text-emerald",
  seated: "bg-terracotta-100 text-terracotta-700",
  completed: "bg-success/10 text-success",
  cancelled: "bg-ivory text-muted",
  no_show: "bg-danger/10 text-danger",
};

const DEPOSIT_STYLE: Record<string, string> = {
  none: "bg-ivory text-muted",
  pending_verify: "bg-amber-100 text-amber-900",
  paid: "bg-emerald-50 text-emerald",
};

type SearchParams = {
  range?: string;
  branch?: string;
  status?: string;
  slot?: string;
  q?: string;
};

export default async function ReservationsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const user = await requirePagePermission("reservations.manage");
  const sp = await searchParams;
  const range = sp.range === "today" || sp.range === "tomorrow" ? sp.range : "all";
  const branchParam = sp.branch && /^\d+$/.test(sp.branch) ? Number(sp.branch) : null;
  const statusParam = sp.status && (RESERVATION_STATUSES as readonly string[]).includes(sp.status)
    ? (sp.status as ReservationStatus)
    : null;
  const slotParam = sp.slot && sp.slot !== "all" ? sp.slot : null;
  const q = (sp.q ?? "").trim().toLowerCase();

  const allBranches = await db
    .select({ id: branches.id, code: branches.code, name: branches.name })
    .from(branches)
    .orderBy(asc(branches.id));
  const bName = (id: number) => allBranches.find((b) => b.id === id)?.name.replace("MANA ", "") ?? "—";
  const full = can(user.role, "customer.viewFull");

  const effectiveBranchId = user.branchId ?? branchParam;
  const today = bangkokDayRange(0);
  const tomorrow = bangkokDayRange(1);

  // Today summary metrics (scoped by branch)
  const todayRows = await db
    .select({
      status: reservations.status,
      partySize: reservations.partySize,
      externalCode: reservations.externalCode,
      branchId: reservations.branchId,
    })
    .from(reservations)
    .where(
      and(
        effectiveBranchId ? eq(reservations.branchId, effectiveBranchId) : undefined,
        gte(reservations.reservedFor, today.start),
        lt(reservations.reservedFor, today.end),
      ),
    );

  // Filtered list query
  const listConditions = [
    effectiveBranchId ? eq(reservations.branchId, effectiveBranchId) : undefined,
    statusParam ? eq(reservations.status, statusParam) : undefined,
    slotParam ? eq(reservations.timeSlot, slotParam) : undefined,
    range === "today" ? and(gte(reservations.reservedFor, today.start), lt(reservations.reservedFor, today.end)) : undefined,
    range === "tomorrow" ? and(gte(reservations.reservedFor, tomorrow.start), lt(reservations.reservedFor, tomorrow.end)) : undefined,
  ].filter(Boolean);

  const rawRows = await db
    .select({
      res: reservations,
      memberCode: customers.code,
      dietaryInfo: customers.dietaryInfo,
      favoriteMenu: customers.favoriteMenu,
      lineId: customers.lineId,
      tierCode: membershipTiers.code,
      tierName: membershipTiers.name,
    })
    .from(reservations)
    .leftJoin(customers, eq(customers.id, reservations.customerId))
    .leftJoin(memberships, eq(memberships.customerId, customers.id))
    .leftJoin(membershipTiers, eq(membershipTiers.id, memberships.tierId))
    .where(listConditions.length > 0 ? and(...listConditions) : undefined)
    .orderBy(range === "all" ? desc(reservations.reservedFor) : asc(reservations.reservedFor))
    .limit(150);

  const rows = q
    ? rawRows.filter(({ res, memberCode }) => {
        const hay = [res.guestName, res.phone, res.externalCode ?? "", res.tableNo ?? "", res.seatingZone ?? "", memberCode ?? ""]
          .join(" ")
          .toLowerCase();
        return hay.includes(q);
      })
    : rawRows;

  // Batched enrichments (zero N+1): visit counts, no-show counts, linked KDS pre-order tickets
  const customerIds = Array.from(new Set(rows.map((r) => r.res.customerId).filter((v): v is number => v !== null)));
  const phones = Array.from(new Set(rows.map((r) => r.res.phone)));
  const externalCodes = Array.from(
    new Set([
      ...rows.map((r) => r.res.externalCode),
      ...todayRows.map((r) => r.externalCode),
    ].filter((v): v is string => Boolean(v))),
  );

  const visitMap = new Map<number, number>();
  if (customerIds.length > 0) {
    const visitCounts = await db
      .select({ customerId: transactions.customerId, count: sql<number>`count(*)::int` })
      .from(transactions)
      .where(inArray(transactions.customerId, customerIds))
      .groupBy(transactions.customerId);
    for (const v of visitCounts) {
      if (v.customerId !== null) visitMap.set(v.customerId, v.count);
    }
  }

  const noShowMap = new Map<string, number>();
  if (phones.length > 0) {
    const noShowCounts = await db
      .select({ phone: reservations.phone, count: sql<number>`count(*)::int` })
      .from(reservations)
      .where(and(inArray(reservations.phone, phones), eq(reservations.status, "no_show")))
      .groupBy(reservations.phone);
    for (const ns of noShowCounts) noShowMap.set(ns.phone, ns.count);
  }

  type KdsLink = { id: number; status: KdsQueueStatus; itemCount: number };
  const kdsMap = new Map<string, KdsLink>();
  if (externalCodes.length > 0) {
    const tickets = await db
      .select({
        id: kdsQueueEvents.id,
        branchId: kdsQueueEvents.branchId,
        externalId: kdsQueueEvents.externalId,
        status: kdsQueueEvents.status,
        items: kdsQueueEvents.items,
      })
      .from(kdsQueueEvents)
      .where(and(eq(kdsQueueEvents.eventType, "booking"), inArray(kdsQueueEvents.externalId, externalCodes)));
    for (const t of tickets) {
      if (!t.externalId) continue;
      const items = Array.isArray(t.items) ? t.items : [];
      kdsMap.set(`${t.branchId}:${t.externalId}`, {
        id: t.id,
        status: t.status,
        itemCount: items.length,
      });
    }
  }

  const todaySummary = {
    total: todayRows.filter((r) => r.status !== "cancelled").length,
    guests: todayRows.filter((r) => r.status !== "cancelled" && r.status !== "no_show").reduce((sum, r) => sum + r.partySize, 0),
    upcoming: todayRows.filter((r) => r.status === "pending" || r.status === "confirmed").length,
    seated: todayRows.filter((r) => r.status === "seated").length,
    noShow: todayRows.filter((r) => r.status === "no_show").length,
    withPreorder: todayRows.filter((r) => r.externalCode && kdsMap.has(`${r.branchId}:${r.externalCode}`)).length,
  };

  function buildFilterHref(next: Partial<SearchParams>): string {
    const params = new URLSearchParams();
    const merged: SearchParams = {
      range: next.range ?? range,
      branch: next.branch ?? (branchParam ? String(branchParam) : undefined),
      status: next.status ?? (statusParam ?? undefined),
      slot: next.slot ?? (slotParam ?? undefined),
      q: next.q ?? (q || undefined),
    };
    if (merged.range && merged.range !== "all") params.set("range", merged.range);
    if (merged.branch && merged.branch !== "all") params.set("branch", merged.branch);
    if (merged.status && merged.status !== "all") params.set("status", merged.status);
    if (merged.slot && merged.slot !== "all") params.set("slot", merged.slot);
    if (merged.q) params.set("q", merged.q);
    const qs = params.toString();
    return qs ? `/reservations?${qs}` : "/reservations";
  }

  return (
    <div className="space-y-5 sm:space-y-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs tracking-[0.2em] text-champagne-700 uppercase">CRM-05 Reservations · Smart Operations</p>
          <h1 className="font-display text-2xl sm:text-3xl">ระบบจองโต๊ะ</h1>
          <p className="text-xs text-muted sm:text-sm">
            เชื่อมข้อมูลเว็บจองโต๊ะ · สถานะครัว KDS (Pre-order) · สมาชิก Tier &amp; แต้ม · แจ้งเตือน LINE OA
          </p>
        </div>
        <Link href="/kds" className="btn-ghost w-full text-xs sm:w-auto">
          เปิดหน้าจอ KDS Queue →
        </Link>
      </header>

      {/* Today summary cards */}
      <section className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3 xl:grid-cols-6">
        <div className="card p-3.5 sm:p-4">
          <p className="text-[11px] text-muted sm:text-xs">โต๊ะวันนี้ ({today.dateKey})</p>
          <p className="mt-1 font-display text-2xl font-semibold text-emerald">{todaySummary.total}</p>
        </div>
        <div className="card p-3.5 sm:p-4">
          <p className="text-[11px] text-muted sm:text-xs">แขกรวมวันนี้</p>
          <p className="mt-1 font-display text-2xl font-semibold">{todaySummary.guests} <span className="text-xs font-normal text-muted">ท่าน</span></p>
        </div>
        <div className="card p-3.5 sm:p-4">
          <p className="text-[11px] text-muted sm:text-xs">รอมาถึง</p>
          <p className="mt-1 font-display text-2xl font-semibold text-amber-800">{todaySummary.upcoming}</p>
        </div>
        <div className="card p-3.5 sm:p-4">
          <p className="text-[11px] text-muted sm:text-xs">เข้าโต๊ะแล้ว</p>
          <p className="mt-1 font-display text-2xl font-semibold text-terracotta-700">{todaySummary.seated}</p>
        </div>
        <div className="card p-3.5 sm:p-4">
          <p className="text-[11px] text-muted sm:text-xs">มี Pre-order (KDS)</p>
          <p className="mt-1 font-display text-2xl font-semibold text-champagne-700">{todaySummary.withPreorder}</p>
        </div>
        <div className="card p-3.5 sm:p-4">
          <p className="text-[11px] text-muted sm:text-xs">No-show วันนี้</p>
          <p className="mt-1 font-display text-2xl font-semibold text-danger">{todaySummary.noShow}</p>
        </div>
      </section>

      <CreateReservationForm branches={allBranches} lockedBranchId={user.branchId} />

      {/* Filter bar */}
      <section className="card space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          {([
            ["today", "วันนี้"],
            ["tomorrow", "พรุ่งนี้"],
            ["all", "ทั้งหมด"],
          ] as const).map(([key, label]) => (
            <Link
              key={key}
              href={buildFilterHref({ range: key })}
              className={`inline-flex min-h-[38px] touch-manipulation items-center rounded-full px-4 py-1 text-xs font-medium transition ${
                range === key ? "bg-emerald text-ivory" : "bg-ivory text-emerald hover:bg-champagne/40"
              }`}
            >
              {label}
            </Link>
          ))}
        </div>

        <form method="get" action="/reservations" className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
          {range !== "all" && <input type="hidden" name="range" value={range} />}
          {user.branchId === null && (
            <select name="branch" defaultValue={branchParam ? String(branchParam) : "all"} className="input sm:text-xs">
              <option value="all">ทุกสาขา</option>
              {allBranches.map((b) => (
                <option key={b.id} value={b.id}>{b.name.replace("MANA ", "")}</option>
              ))}
            </select>
          )}
          <select name="status" defaultValue={statusParam ?? "all"} className="input sm:text-xs">
            <option value="all">ทุกสถานะ</option>
            {RESERVATION_STATUSES.map((st) => (
              <option key={st} value={st}>{RESERVATION_STATUS_LABEL[st]}</option>
            ))}
          </select>
          <select name="slot" defaultValue={slotParam ?? "all"} className="input sm:text-xs">
            <option value="all">ทุกรอบเวลา</option>
            {COMMON_TIME_SLOTS.map((slot) => (
              <option key={slot} value={slot}>{slot}</option>
            ))}
          </select>
          <input
            name="q"
            defaultValue={sp.q ?? ""}
            placeholder="ค้นหาชื่อ, เบอร์, รหัสจอง, โต๊ะ…"
            className="input sm:text-xs"
          />
          <div className="flex gap-2">
            <button type="submit" className="btn-primary flex-1 text-xs">กรองข้อมูล</button>
            <Link href="/reservations" className="btn-ghost text-xs">ล้าง</Link>
          </div>
        </form>
      </section>

      {/* Mobile & Phone Card View (< md: Android & iPhone friendly, zero horizontal scroll) */}
      <section className="space-y-3 md:hidden">
        <h2 className="px-1 font-semibold">รายการจอง ({rows.length})</h2>
        {rows.length === 0 ? (
          <div className="card py-8 text-center text-sm text-muted">ไม่พบรายการจองโต๊ะตามตัวกรองที่เลือก</div>
        ) : (
          rows.map(({ res, memberCode, dietaryInfo, favoriteMenu, lineId, tierCode, tierName }) => {
            const noShows = noShowMap.get(res.phone) ?? 0;
            const visits = res.customerId ? (visitMap.get(res.customerId) ?? 0) : 0;
            const kdsTicket = res.externalCode ? kdsMap.get(`${res.branchId}:${res.externalCode}`) : undefined;
            const depositBaht = Math.round((res.depositAmountSatang ?? 0) / 100);

            return (
              <article key={res.id} className="card space-y-3 p-4">
                {/* Header */}
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h3 className="text-base font-semibold text-charcoal">
                        {res.customerId ? (
                          <Link href={`/customers/${res.customerId}`} className="underline-offset-2 hover:underline">
                            {res.guestName}
                          </Link>
                        ) : (
                          res.guestName
                        )}
                      </h3>
                      {tierName && (
                        <span className="chip bg-champagne/40 text-[10px] font-semibold text-emerald">
                          {tierCode ?? tierName}
                        </span>
                      )}
                      {memberCode && <span className="font-mono text-[11px] text-champagne-700">{memberCode}</span>}
                    </div>
                    <p className="mt-0.5 text-xs font-medium text-emerald">
                      {formatDateTime(res.reservedFor)}
                      {res.timeSlot ? ` · รอบ ${res.timeSlot}` : ""}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <span className={`chip ${STATUS_STYLE[res.status] ?? ""}`}>{RESERVATION_STATUS_LABEL[res.status]}</span>
                    <span className="text-xs font-semibold text-charcoal">{res.partySize} ท่าน</span>
                  </div>
                </div>

                {/* Details */}
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                  <span className="font-medium text-charcoal">{bName(res.branchId)}</span>
                  {res.seatingZone && <span>{res.seatingZone}</span>}
                  {res.externalCode && <span className="font-mono text-champagne-700">#{res.externalCode}</span>}
                  {full ? (
                    <a href={`tel:${res.phone}`} className="font-mono text-emerald underline underline-offset-2">
                      {displayPhone(res.phone)}
                    </a>
                  ) : (
                    <span className="font-mono">{maskPhone(res.phone)}</span>
                  )}
                  <span>{res.source}</span>
                  {res.customerId && <span>มาแล้ว {visits} ครั้ง</span>}
                </div>

                {favoriteMenu && <p className="text-xs text-muted">เมนูโปรด: {favoriteMenu}</p>}
                {res.note && <p className="rounded-xl bg-ivory px-3 py-2 text-xs text-charcoal">{res.note}</p>}
                {dietaryInfo && <p className="text-xs font-medium text-amber-800">⚠ แพ้อาหาร: {dietaryInfo}</p>}
                {hasNoShowWarning(noShows) && (
                  <p className="inline-block rounded-lg bg-danger/10 px-2 py-1 text-xs font-semibold text-danger">
                    ⚠ ประวัติ No-show {noShows} ครั้ง
                  </p>
                )}

                {/* KDS Pre-order box */}
                {kdsTicket && (
                  <div className="rounded-xl border border-champagne/60 bg-ivory/80 p-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <Link href="/kds" className="font-semibold text-emerald underline-offset-2 hover:underline">
                        🍽 Pre-order {kdsTicket.itemCount} รายการ
                      </Link>
                      <span className="chip bg-white text-[11px]">{KDS_STATUS_LABEL[kdsTicket.status]}</span>
                    </div>
                    {res.status === "seated" && (kdsTicket.status === "new" || kdsTicket.status === "acknowledged") && (
                      <form action={notifyKitchenStartAction}>
                        <input type="hidden" name="kdsEventId" value={kdsTicket.id} />
                        <input type="hidden" name="reservationId" value={res.id} />
                        <button className="btn-primary w-full text-xs">แจ้งครัวเริ่มทำอาหาร</button>
                      </form>
                    )}
                  </div>
                )}

                {/* Inline Table & Deposit */}
                <form action={updateReservationDetailsAction} className="grid grid-cols-12 gap-2 border-t border-line pt-3">
                  <input type="hidden" name="id" value={res.id} />
                  <input
                    name="tableNo"
                    defaultValue={res.tableNo ?? ""}
                    placeholder="เลขโต๊ะ"
                    aria-label="หมายเลขโต๊ะ"
                    className="input col-span-4 py-1.5 text-sm"
                  />
                  <select name="depositStatus" defaultValue={res.depositStatus} className="input col-span-5 py-1.5 text-sm">
                    {DEPOSIT_STATUSES.map((ds) => (
                      <option key={ds} value={ds}>{DEPOSIT_STATUS_LABEL[ds]}</option>
                    ))}
                  </select>
                  <button className="btn-ghost col-span-3 px-2 py-1.5 text-xs">บันทึก</button>
                </form>
                {depositBaht > 0 && (
                  <p className="text-xs text-muted">
                    มัดจำ: <span className={`chip ${DEPOSIT_STYLE[res.depositStatus] ?? ""}`}>{DEPOSIT_STATUS_LABEL[res.depositStatus]} ฿{depositBaht.toLocaleString("th-TH")}</span>
                  </p>
                )}

                {/* Touch-friendly Quick Actions */}
                <div className="flex flex-wrap gap-2 border-t border-line pt-3">
                  {res.status === "pending" && (
                    <form action={updateReservationStatusAction} className="flex-1">
                      <input type="hidden" name="id" value={res.id} />
                      <input type="hidden" name="status" value="confirmed" />
                      <button className="btn-primary w-full text-xs">ยืนยัน</button>
                    </form>
                  )}
                  {res.status === "confirmed" && (
                    <form action={updateReservationStatusAction} className="flex-1">
                      <input type="hidden" name="id" value={res.id} />
                      <input type="hidden" name="status" value="seated" />
                      <button className="btn-accent w-full text-xs">เช็กอิน (นั่งแล้ว)</button>
                    </form>
                  )}
                  {res.status === "seated" && (
                    <form action={updateReservationStatusAction} className="flex-1">
                      <input type="hidden" name="id" value={res.id} />
                      <input type="hidden" name="status" value="completed" />
                      <button className="btn-primary w-full text-xs">เสร็จสิ้น</button>
                    </form>
                  )}
                  {(res.status === "pending" || res.status === "confirmed") && (
                    <>
                      <form action={updateReservationStatusAction}>
                        <input type="hidden" name="id" value={res.id} />
                        <input type="hidden" name="status" value="no_show" />
                        <button className="btn-ghost px-3 text-xs text-danger">No-show</button>
                      </form>
                      <form action={updateReservationStatusAction}>
                        <input type="hidden" name="id" value={res.id} />
                        <input type="hidden" name="status" value="cancelled" />
                        <button className="btn-ghost px-3 text-xs text-muted">ยกเลิก</button>
                      </form>
                    </>
                  )}
                </div>

                {/* Member Visit + LINE OA buttons */}
                {(res.customerId || lineId || res.lineNotifiedAt) && (
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    {res.customerId && (res.status === "seated" || res.status === "completed") && (
                      <Link
                        href={`/customers/${res.customerId}`}
                        className="inline-flex min-h-[38px] items-center rounded-xl border border-emerald/30 bg-emerald-50 px-3 font-medium text-emerald"
                      >
                        บันทึกยอด / แต้ม →
                      </Link>
                    )}
                    {lineId && (res.status === "pending" || res.status === "confirmed") && (
                      <>
                        <form action={sendReservationLineNotificationAction}>
                          <input type="hidden" name="id" value={res.id} />
                          <input type="hidden" name="type" value="confirmed" />
                          <button className="btn-ghost min-h-[38px] px-3 py-1 text-xs text-emerald">ส่ง LINE ยืนยัน</button>
                        </form>
                        <form action={sendReservationLineNotificationAction}>
                          <input type="hidden" name="id" value={res.id} />
                          <input type="hidden" name="type" value="reminder" />
                          <button className="btn-ghost min-h-[38px] px-3 py-1 text-xs text-amber-800">เตือนก่อนนัด</button>
                        </form>
                      </>
                    )}
                    {res.lineNotifiedAt && (
                      <span className="text-[11px] text-muted">LINE ล่าสุด {formatDateTime(res.lineNotifiedAt)}</span>
                    )}
                  </div>
                )}
              </article>
            );
          })
        )}
      </section>

      {/* Tablet & Desktop Table View (>= md) */}
      <section className="card hidden overflow-x-auto p-0 md:block">
        <h2 className="px-5 pt-5 pb-2 font-semibold">รายการจอง ({rows.length})</h2>
        <table className="w-full min-w-[960px]">
          <thead>
            <tr>
              <th className="th">วันเวลา / รหัส</th>
              <th className="th">สาขา / โซน / โต๊ะ / มัดจำ</th>
              <th className="th">ผู้จอง / สมาชิก</th>
              <th className="th text-right">คน</th>
              <th className="th">Pre-order (KDS) &amp; หมายเหตุ</th>
              <th className="th">สถานะ &amp; การดำเนินการด่วน</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ res, memberCode, dietaryInfo, favoriteMenu, lineId, tierCode, tierName }) => {
              const noShows = noShowMap.get(res.phone) ?? 0;
              const visits = res.customerId ? (visitMap.get(res.customerId) ?? 0) : 0;
              const kdsTicket = res.externalCode ? kdsMap.get(`${res.branchId}:${res.externalCode}`) : undefined;
              const depositBaht = Math.round((res.depositAmountSatang ?? 0) / 100);

              return (
                <tr key={res.id} className="align-top">
                  <td className="td text-xs">
                    <p className="font-semibold">{formatDateTime(res.reservedFor)}</p>
                    {res.timeSlot && <p className="text-muted">รอบ {res.timeSlot}</p>}
                    {res.externalCode && <p className="mt-0.5 font-mono text-[11px] text-champagne-700">#{res.externalCode}</p>}
                  </td>

                  <td className="td text-xs">
                    <p className="text-sm font-medium">{bName(res.branchId)}</p>
                    {res.seatingZone && <p className="text-muted">{res.seatingZone}</p>}
                    <form action={updateReservationDetailsAction} className="mt-1.5 flex flex-wrap items-center gap-1">
                      <input type="hidden" name="id" value={res.id} />
                      <input
                        name="tableNo"
                        defaultValue={res.tableNo ?? ""}
                        placeholder="โต๊ะ"
                        aria-label="หมายเลขโต๊ะ"
                        className="input w-16 py-0.5 sm:text-xs"
                      />
                      <select name="depositStatus" defaultValue={res.depositStatus} className="input w-auto py-0.5 sm:text-[11px]">
                        {DEPOSIT_STATUSES.map((ds) => (
                          <option key={ds} value={ds}>{DEPOSIT_STATUS_LABEL[ds]}</option>
                        ))}
                      </select>
                      <button className="btn-ghost px-2 py-0.5 text-[11px]">บันทึก</button>
                    </form>
                    <div className="mt-1 flex items-center gap-1.5">
                      <span className={`chip text-[10px] ${DEPOSIT_STYLE[res.depositStatus] ?? ""}`}>
                        {DEPOSIT_STATUS_LABEL[res.depositStatus]}
                        {depositBaht > 0 ? ` ฿${depositBaht.toLocaleString("th-TH")}` : ""}
                      </span>
                    </div>
                  </td>

                  <td className="td">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="font-medium">
                        {res.customerId ? (
                          <Link href={`/customers/${res.customerId}`} className="hover:underline">
                            {res.guestName}
                          </Link>
                        ) : (
                          res.guestName
                        )}
                      </p>
                      {tierName && (
                        <span className="chip bg-champagne/40 text-[10px] font-semibold text-emerald">
                          {tierCode ?? tierName}
                        </span>
                      )}
                      {memberCode && <span className="font-mono text-[11px] text-champagne-700">{memberCode}</span>}
                    </div>
                    <p className="font-mono text-xs text-muted">
                      {full ? (
                        <a href={`tel:${res.phone}`} className="hover:text-emerald hover:underline">{displayPhone(res.phone)}</a>
                      ) : (
                        maskPhone(res.phone)
                      )}{" "}
                      · {res.source}
                      {res.customerId ? ` · มาแล้ว ${visits} ครั้ง` : ""}
                    </p>
                    {favoriteMenu && <p className="mt-0.5 text-[11px] text-muted">เมนูโปรด: {favoriteMenu}</p>}
                    {hasNoShowWarning(noShows) && (
                      <p className="mt-1 inline-block rounded bg-danger/10 px-1.5 py-0.5 text-[11px] font-semibold text-danger">
                        ⚠ ประวัติ No-show {noShows} ครั้ง
                      </p>
                    )}
                  </td>

                  <td className="td text-right font-semibold">{res.partySize}</td>

                  <td className="td space-y-1 text-xs">
                    {kdsTicket && (
                      <div className="rounded-lg border border-champagne/60 bg-ivory/70 p-1.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Link href="/kds" className="font-semibold text-emerald hover:underline">
                            🍽 Pre-order {kdsTicket.itemCount} รายการ
                          </Link>
                          <span className="chip bg-white text-[10px]">
                            {KDS_STATUS_LABEL[kdsTicket.status]}
                          </span>
                        </div>
                        {res.status === "seated" && (kdsTicket.status === "new" || kdsTicket.status === "acknowledged") && (
                          <form action={notifyKitchenStartAction} className="mt-1">
                            <input type="hidden" name="kdsEventId" value={kdsTicket.id} />
                            <input type="hidden" name="reservationId" value={res.id} />
                            <button className="rounded bg-emerald px-2 py-0.5 text-[11px] font-medium text-ivory hover:opacity-90">
                              แจ้งครัวเริ่มทำอาหาร
                            </button>
                          </form>
                        )}
                      </div>
                    )}
                    {res.note && <p>{res.note}</p>}
                    {dietaryInfo && <p className="text-amber-800">⚠ แพ้อาหาร: {dietaryInfo}</p>}
                    {!res.note && !dietaryInfo && !kdsTicket && <span className="text-muted">—</span>}
                  </td>

                  <td className="td space-y-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={`chip ${STATUS_STYLE[res.status] ?? ""}`}>{RESERVATION_STATUS_LABEL[res.status]}</span>

                      {res.status === "pending" && (
                        <form action={updateReservationStatusAction}>
                          <input type="hidden" name="id" value={res.id} />
                          <input type="hidden" name="status" value="confirmed" />
                          <button className="rounded bg-emerald px-2.5 py-1 text-xs font-medium text-ivory hover:opacity-90">
                            ยืนยัน
                          </button>
                        </form>
                      )}
                      {res.status === "confirmed" && (
                        <form action={updateReservationStatusAction}>
                          <input type="hidden" name="id" value={res.id} />
                          <input type="hidden" name="status" value="seated" />
                          <button className="rounded bg-terracotta-700 px-2.5 py-1 text-xs font-medium text-white hover:opacity-90">
                            เช็กอิน (นั่งแล้ว)
                          </button>
                        </form>
                      )}
                      {res.status === "seated" && (
                        <form action={updateReservationStatusAction}>
                          <input type="hidden" name="id" value={res.id} />
                          <input type="hidden" name="status" value="completed" />
                          <button className="rounded bg-emerald px-2.5 py-1 text-xs font-medium text-ivory hover:opacity-90">
                            เสร็จสิ้น
                          </button>
                        </form>
                      )}
                      {(res.status === "pending" || res.status === "confirmed") && (
                        <>
                          <form action={updateReservationStatusAction}>
                            <input type="hidden" name="id" value={res.id} />
                            <input type="hidden" name="status" value="no_show" />
                            <button className="btn-ghost px-2 py-1 text-xs text-danger">No-show</button>
                          </form>
                          <form action={updateReservationStatusAction}>
                            <input type="hidden" name="id" value={res.id} />
                            <input type="hidden" name="status" value="cancelled" />
                            <button className="btn-ghost px-2 py-1 text-xs text-muted">ยกเลิก</button>
                          </form>
                        </>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      {res.customerId && (res.status === "seated" || res.status === "completed") && (
                        <Link
                          href={`/customers/${res.customerId}`}
                          className="rounded border border-emerald/30 bg-emerald-50 px-2 py-0.5 font-medium text-emerald hover:bg-emerald-100"
                        >
                          บันทึกยอด / แต้ม →
                        </Link>
                      )}
                      {lineId && (res.status === "pending" || res.status === "confirmed") && (
                        <>
                          <form action={sendReservationLineNotificationAction}>
                            <input type="hidden" name="id" value={res.id} />
                            <input type="hidden" name="type" value="confirmed" />
                            <button className="rounded border border-line bg-white px-2 py-0.5 text-emerald hover:bg-ivory">
                              ส่ง LINE ยืนยัน
                            </button>
                          </form>
                          <form action={sendReservationLineNotificationAction}>
                            <input type="hidden" name="id" value={res.id} />
                            <input type="hidden" name="type" value="reminder" />
                            <button className="rounded border border-line bg-white px-2 py-0.5 text-amber-800 hover:bg-ivory">
                              เตือนก่อนนัด
                            </button>
                          </form>
                        </>
                      )}
                      {res.lineNotifiedAt && (
                        <span className="text-muted">LINE ล่าสุด {formatDateTime(res.lineNotifiedAt)}</span>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="td py-8 text-center text-muted">
                  ไม่พบรายการจองโต๊ะตามตัวกรองที่เลือก
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>
    </div>
  );
}
