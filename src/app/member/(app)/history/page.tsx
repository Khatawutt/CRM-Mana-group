import { notFound } from "next/navigation";
import { db } from "@/db";
import { branches } from "@/db/schema";
import { requireMember } from "@/lib/member-session";
import { getCustomer } from "@/lib/customers";
import { formatBaht, formatDate } from "@/lib/format";

const ENTRY: Record<string, string> = { earn: "สะสมแต้ม", redeem: "แลกแต้ม", adjust: "ปรับแต้ม", expire: "แต้มหมดอายุ", reverse: "คืนแต้ม" };

export default async function MemberHistory({ searchParams }: PageProps<"/member/history">) {
  const me = await requireMember();
  const sp = await searchParams;
  const tab = sp.tab === "points" ? "points" : "visits";
  const d = await getCustomer(me.id);
  if (!d) notFound();
  const branchList = await db.select({ id: branches.id, name: branches.name }).from(branches);
  const bName = (id: number | null) => branchList.find((b) => b.id === id)?.name ?? "MANA";

  return (
    <main className="px-5 pt-6">
      <p className="text-[11px] tracking-[0.3em] text-champagne-700">HISTORY</p>
      <h1 className="font-display text-3xl">ประวัติ</h1>

      <div className="mt-4 grid grid-cols-2 rounded-xl bg-white p-1 text-sm">
        <a href="/member/history" className={`rounded-lg py-2 text-center ${tab === "visits" ? "bg-emerald text-ivory" : ""}`}>การใช้บริการ</a>
        <a href="/member/history?tab=points" className={`rounded-lg py-2 text-center ${tab === "points" ? "bg-emerald text-ivory" : ""}`}>แต้มสะสม</a>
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
      ) : (
        <>
          <div className="mt-4 rounded-2xl bg-emerald p-5 text-ivory">
            <p className="text-[11px] text-champagne">แต้มคงเหลือ</p>
            <p className="font-display text-4xl">{d.stats.points.toLocaleString()}</p>
          </div>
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
      )}
    </main>
  );
}
