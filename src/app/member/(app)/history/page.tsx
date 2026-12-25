import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/db";
import { branches } from "@/db/schema";
import { requireMember } from "@/lib/member-session";
import { getCustomer } from "@/lib/customers";
import { formatBaht, formatDate, formatDateTime } from "@/lib/format";
import { PointsCampaignBanner } from "@/components/points-campaign-banner";

const ENTRY: Record<string, string> = { earn: "สะสมแต้ม", redeem: "แลกแต้ม", adjust: "ปรับแต้ม", expire: "แต้มหมดอายุ", reverse: "คืนแต้ม" };
const RES_STATUS: Record<string, { label: string; cls: string }> = {
  pending: { label: "รอยืนยัน", cls: "bg-amber-50 text-amber-800" },
  confirmed: { label: "ยืนยันแล้ว", cls: "bg-emerald/10 text-emerald" },
  seated: { label: "เข้าใช้บริการ", cls: "bg-sky-50 text-sky-800" },
  completed: { label: "เสร็จสิ้น", cls: "bg-ivory text-muted" },
  cancelled: { label: "ยกเลิก", cls: "bg-red-50 text-red-700" },
  no_show: { label: "ไม่มาตามนัด", cls: "bg-red-50 text-red-700" },
};

export default async function MemberHistory({ searchParams }: PageProps<"/member/history">) {
  const me = await requireMember();
  const sp = await searchParams;
  const tab = sp.tab === "points" ? "points" : sp.tab === "reservations" ? "reservations" : "visits";
  const d = await getCustomer(me.id);
  if (!d) notFound();
  const branchList = await db.select({ id: branches.id, name: branches.name }).from(branches);
  const bName = (id: number | null) => branchList.find((b) => b.id === id)?.name ?? "MANA";

  return (
    <main className="px-5 pt-6">
      <p className="text-[11px] tracking-[0.3em] text-champagne-700">HISTORY</p>
      <h1 className="font-display text-3xl">ประวัติ</h1>

      <div className="mt-4 grid grid-cols-3 rounded-xl bg-white p-1 text-sm">
        <Link href="/member/history" className={`rounded-lg py-2 text-center ${tab === "visits" ? "bg-emerald text-ivory" : ""}`}>
          การใช้บริการ
        </Link>
        <Link href="/member/history?tab=points" className={`rounded-lg py-2 text-center ${tab === "points" ? "bg-emerald text-ivory" : ""}`}>
          แต้มสะสม
        </Link>
        <Link href="/member/history?tab=reservations" className={`rounded-lg py-2 text-center ${tab === "reservations" ? "bg-emerald text-ivory" : ""}`}>
          การจองโต๊ะ
        </Link>
      </div>

      {tab === "visits" ? (
        <ul className="mt-4 space-y-2">
          {d.transactions.map((t) => {
            const pts = d.ledger.find((l) => l.transactionId === t.id)?.points ?? 0;
            return (
              <li key={t.id} className="flex items-center justify-between rounded-xl border border-line bg-white px-4 py-3">
                <div>
                  <p className="text-sm font-medium">{bName(t.branchId)}</p>
                  <p className="text-xs text-muted">{formatDate(t.occurredAt)}{t.guests ? ` · ${t.guests} ท่าน` : ""}</p>
                </div>
                <div className="text-right">
                  <p className="text-sm">{formatBaht(t.netAmountSatang)}</p>
                  {pts > 0 && <p className="text-xs text-success">+{pts} แต้ม</p>}
                </div>
              </li>
            );
          })}
          {d.transactions.length === 0 && <li className="py-10 text-center text-sm text-muted">ยังไม่มีประวัติการใช้บริการ</li>}
        </ul>
      ) : tab === "points" ? (
        <>
          <div className="mt-4 rounded-2xl bg-emerald p-5 text-ivory">
            <p className="text-[11px] text-champagne">แต้มคงเหลือ</p>
            <p className="font-display text-4xl">{d.stats.points.toLocaleString()}</p>
          </div>
          <PointsCampaignBanner variant="member" className="mt-3" />
          <ul className="mt-4 space-y-2">
            {d.ledger.map((l) => (
              <li key={l.id} className="flex items-center justify-between rounded-xl border border-line bg-white px-4 py-3">
                <div>
                  <p className="text-sm font-medium">{ENTRY[l.type]}</p>
                  <p className="text-xs text-muted">{formatDate(l.createdAt)}{l.branchId ? ` · ${bName(l.branchId)}` : ""}</p>
                </div>
                <p className={`font-medium ${l.points < 0 ? "text-danger" : "text-success"}`}>{l.points > 0 ? "+" : ""}{l.points}</p>
              </li>
            ))}
            {d.ledger.length === 0 && <li className="py-10 text-center text-sm text-muted">ยังไม่มีรายการแต้ม</li>}
          </ul>
        </>
      ) : (
        <ul className="mt-4 space-y-2">
          {d.reservations.map((r) => {
            const st = RES_STATUS[r.status] ?? { label: r.status, cls: "bg-ivory text-charcoal" };
            return (
              <li key={r.id} className="rounded-xl border border-line bg-white px-4 py-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-medium">{bName(r.branchId)}</p>
                  <span className={`chip ${st.cls}`}>{st.label}</span>
                </div>
                <p className="mt-1 text-xs text-muted">
                  {formatDateTime(r.reservedFor)} · {r.partySize} ท่าน
                </p>
                {r.note && <p className="mt-1 text-xs text-charcoal/80">หมายเหตุ: {r.note}</p>}
              </li>
            );
          })}
          {d.reservations.length === 0 && <li className="py-10 text-center text-sm text-muted">ยังไม่มีประวัติการจองโต๊ะ</li>}
        </ul>
      )}
    </main>
  );
}
