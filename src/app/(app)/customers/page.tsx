import Link from "next/link";
import { db } from "@/db";
import { branches } from "@/db/schema";
import { requirePagePermission } from "@/lib/session";
import { can } from "@/lib/permissions";
import { listCustomers } from "@/lib/customers";
import { SEGMENTS, type SegmentKey } from "@/lib/segments";
import { displayPhone, formatBaht, formatDate, fullName, maskPhone } from "@/lib/format";
import { SegmentChip, TierChip } from "@/components/chips";

const PAGE = 50;

export default async function CustomersPage({ searchParams }: PageProps<"/customers">) {
  const user = await requirePagePermission("customer.search");
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q : "";
  const seg = (typeof sp.segment === "string" ? sp.segment : "") as SegmentKey | "";
  const page = Math.max(1, Number(sp.page) || 1);
  const full = can(user.role, "customer.viewFull");

  // Staff: limited search — must type at least 3 characters, max 20 results, masked phone.
  const staffNeedsQuery = !full && q.trim().length < 3;
  const all = staffNeedsQuery ? [] : await listCustomers({ q, limit: full ? 5000 : 20 });
  const filtered = seg ? all.filter((c) => c.segment === seg) : all;
  const rows = full ? filtered.slice((page - 1) * PAGE, page * PAGE) : filtered;
  const branchList = await db.select().from(branches);
  const bName = (id: number | null) => branchList.find((b) => b.id === id)?.name.replace("MANA ", "") ?? "—";
  const pages = Math.ceil(filtered.length / PAGE);
  const qs = (p: Record<string, string | number>) =>
    "?" + new URLSearchParams({ ...(q && { q }), ...(seg && { segment: seg }), ...Object.fromEntries(Object.entries(p).map(([k, v]) => [k, String(v)])) });

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs tracking-[0.2em] text-champagne-700 uppercase">Central Customer Database</p>
          <h1 className="font-display text-3xl">Customers</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          {can(user.role, "export.data") && (
            <a
              href={`/api/export/customers?${new URLSearchParams({ ...(q && { q }), ...(seg && { segment: seg }) })}`}
              className="btn-ghost"
            >
              Export CSV
            </a>
          )}
          {can(user.role, "customer.create") && <Link href="/customers/new" className="btn-primary">+ สมัครสมาชิก</Link>}
        </div>
      </header>

      <form className="card flex flex-wrap gap-3" action="/customers">
        <input name="q" defaultValue={q} placeholder="ค้นหา ชื่อ / ชื่อเล่น / เบอร์โทร / รหัสสมาชิก" className="input min-w-0 flex-1" autoFocus />
        {full && (
          <select name="segment" defaultValue={seg} className="input w-auto">
            <option value="">ทุกกลุ่มลูกค้า</option>
            {SEGMENTS.map((s) => <option key={s.key} value={s.key}>{s.label} · {s.th}</option>)}
          </select>
        )}
        <button className="btn-primary">ค้นหา</button>
      </form>

      {staffNeedsQuery ? (
        <p className="card text-sm text-muted">พิมพ์อย่างน้อย 3 ตัวอักษร (เช่น 4 ตัวท้ายเบอร์โทร) เพื่อค้นหาสมาชิก</p>
      ) : (
        <div className="card overflow-x-auto p-0">
          <table className="w-full min-w-[720px]">
            <thead>
              <tr>
                <th className="th">สมาชิก</th>
                <th className="th">เบอร์โทร</th>
                <th className="th">ระดับ</th>
                <th className="th">กลุ่ม</th>
                <th className="th">สาขาประจำ</th>
                <th className="th text-right">ครั้ง</th>
                {full && <th className="th text-right">ยอดสะสม</th>}
                <th className="th">มาล่าสุด</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id} className="hover:bg-ivory/60">
                  <td className="td">
                    <Link href={`/customers/${c.id}`} className="font-medium hover:underline">{fullName(c)}</Link>
                    <p className="font-mono text-[11px] text-muted">{c.code}</p>
                  </td>
                  <td className="td font-mono text-xs">{full ? displayPhone(c.phone) : maskPhone(c.phone)}</td>
                  <td className="td"><TierChip code={c.tierCode} name={c.tierName} /></td>
                  <td className="td"><SegmentChip segment={c.segment} /></td>
                  <td className="td">{bName(c.preferredBranchId)}</td>
                  <td className="td text-right">{c.visits}</td>
                  {full && <td className="td text-right">{formatBaht(c.totalSatang)}</td>}
                  <td className="td text-xs">{formatDate(c.lastVisitAt)}</td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr><td colSpan={8} className="td py-8 text-center text-muted">ไม่พบลูกค้า</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {full && pages > 1 && (
        <div className="flex items-center justify-between text-sm">
          <span className="text-muted">ทั้งหมด {filtered.length} ราย · หน้า {page}/{pages}</span>
          <div className="flex gap-2">
            {page > 1 && <Link className="btn-ghost" href={qs({ page: page - 1 })}>ก่อนหน้า</Link>}
            {page < pages && <Link className="btn-ghost" href={qs({ page: page + 1 })}>ถัดไป</Link>}
          </div>
        </div>
      )}
    </div>
  );
}
