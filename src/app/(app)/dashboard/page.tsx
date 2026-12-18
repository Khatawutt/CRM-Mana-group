import Link from "next/link";
import { db } from "@/db";
import { branches } from "@/db/schema";
import { requirePagePermission } from "@/lib/session";
import { can } from "@/lib/permissions";
import { isProductionMode } from "@/lib/app-mode";
import { getDashboard, PERIODS, type PeriodKey } from "@/lib/dashboard";
import { formatBaht, formatDate, formatNumber, formatPercent, fullName } from "@/lib/format";

const TH_MONTH = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];

export default async function DashboardPage({ searchParams }: PageProps<"/dashboard">) {
  const user = await requirePagePermission("dashboard.own");
  const sp = await searchParams;
  const allBranches = await db.select().from(branches);
  const canAll = can(user.role, "dashboard.all");

  // Server-side scope: supervisors only ever get their own branch, whatever the URL says.
  const requested = Number(sp.branch) || null;
  const branchId = canAll ? (allBranches.some((b) => b.id === requested) ? requested : null) : user.branchId;
  const period = (Object.keys(PERIODS).includes(String(sp.period)) ? sp.period : "month") as PeriodKey;
  const d = await getDashboard({ branchId, period });
  const branchLabel = branchId ? allBranches.find((b) => b.id === branchId)?.name : "All Branches";
  const maxBranch = Math.max(1, ...d.byBranch.map((b) => b.revenue));
  const maxMonth = Math.max(1, ...d.monthly.map((m) => m.revenue));
  const maxSeg = Math.max(1, ...d.segments.map((s) => s.count));

  const link = (p: Record<string, string | number | null>) => {
    const q = new URLSearchParams();
    const merged = { branch: branchId, period, ...p };
    Object.entries(merged).forEach(([k, v]) => v && q.set(k, String(v)));
    return `/dashboard?${q}`;
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs tracking-[0.2em] text-champagne-700 uppercase">MANA Customer Intelligence</p>
          <h1 className="font-display text-3xl">{canAll ? "Owner Dashboard" : "Branch Dashboard"}</h1>
          <p className="text-sm text-muted">
            {branchLabel} · {PERIODS[period]} ({formatDate(d.range.start)} – {formatDate(d.range.end)})
          </p>
        </div>
        <div className="flex flex-wrap gap-2 text-sm">
          {canAll && (
            <div className="flex overflow-hidden rounded-lg border border-line bg-white">
              {[{ id: null, name: "ทุกสาขา" }, ...allBranches.map((b) => ({ id: b.id, name: b.name.replace("MANA ", "") }))].map((b) => (
                <Link key={b.name} href={link({ branch: b.id })}
                  className={`px-3 py-1.5 ${branchId === b.id ? "bg-emerald text-ivory" : "hover:bg-ivory"}`}>{b.name}</Link>
              ))}
            </div>
          )}
          <div className="flex overflow-hidden rounded-lg border border-line bg-white">
            {(Object.keys(PERIODS) as PeriodKey[]).map((p) => (
              <Link key={p} href={link({ period: p })}
                className={`px-3 py-1.5 ${period === p ? "bg-emerald text-ivory" : "hover:bg-ivory"}`}>{PERIODS[p]}</Link>
            ))}
          </div>
          {can(user.role, "export.data") && (
            <a
              href={`/api/export/transactions?${new URLSearchParams({ period, ...(branchId ? { branch: String(branchId) } : {}) })}`}
              className="btn-ghost py-1.5"
            >
              Export บิล CSV
            </a>
          )}
        </div>
      </header>

      {can(user.role, "campaigns.manage") && (
        <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-gradient-to-r from-emerald via-[#1b4638] to-sage px-5 py-4 text-ivory shadow-sm">
          <div>
            <p className="text-[11px] font-medium tracking-[0.25em] text-champagne uppercase">MANA Lifestyle Club · Campaigns</p>
            <p className="mt-0.5 text-sm font-medium sm:text-base">
              แคมเปญที่เปิดใช้งาน {formatNumber(d.campaigns.active)} รายการ · แจกคูปองแล้ว {formatNumber(d.campaigns.issued)} ใบ · ใช้สิทธิ์แล้ว {formatNumber(d.campaigns.used)} ใบ
            </p>
          </div>
          <Link href="/campaigns" className="btn-accent rounded-full px-5">
            จัดการแคมเปญ &amp; คูปอง →
          </Link>
        </section>
      )}

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-3 xl:grid-cols-6">
        <Kpi label="Total Members" value={formatNumber(d.totalMembers)} hint={branchId ? "สมัครที่สาขานี้" : "ทั้งสองสาขา"} />
        <Kpi label="New Customers" value={formatNumber(d.newCustomers)} hint="สมัครใหม่ในช่วงเวลา" />
        <Kpi label="Repeat Customer Rate" value={formatPercent(d.repeatRate)} hint={`จาก ${d.activeCustomers} รายที่มาใช้บริการ`} />
        <Kpi label="Avg Spending / Visit" value={formatBaht(d.avgSpendSatang)} hint={`${formatNumber(d.memberBills)} บิลสมาชิก`} />
        <Kpi label="VIP Customers" value={formatNumber(d.vipCustomers)} hint="ระดับ SAGE (ยอด 50,000+ ภายใน 2 ปี)" />
        <Kpi label="Member Revenue" value={formatBaht(d.memberRevenueSatang)} hint="ยอดจากบิลที่ผูกสมาชิก" />
      </div>

      {/* CRM-10 Customer Intelligence Strip */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-3 xl:grid-cols-5">
        <Kpi label="Avg Customer CLV" value={formatBaht(d.intelligence.avgClvSatang)} hint="มูลค่าสะสมเฉลี่ยต่อสมาชิกที่ใช้จ่าย" />
        <Kpi label="Campaign Conversion" value={formatPercent(d.intelligence.campaignConversion)} hint={`ตอบรับ ${d.intelligence.campaignConverted}/${d.intelligence.campaignRecipients} ราย`} />
        <Kpi label="Coupon Redemption Rate" value={formatPercent(d.intelligence.redemptionRate)} hint={`ใช้แล้ว ${d.campaigns.used}/${d.campaigns.issued} ใบ`} />
        <Kpi label="Catering Win Rate" value={formatPercent(d.intelligence.cateringWinRate)} hint="อัตราปิดการขายงานจัดเลี้ยง" />
        <Kpi
          label="Customer Satisfaction"
          value={d.intelligence.avgRating !== null ? `${d.intelligence.avgRating.toFixed(1)} / 5` : "—"}
          hint={`จาก ${d.intelligence.feedbackCount} คะแนนประเมิน`}
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <section className="card lg:col-span-2">
          <h2 className="mb-4 font-semibold">ยอดจากสมาชิกรายเดือน (6 เดือน)</h2>
          <div className="flex h-48 items-end gap-3">
            {d.monthly.map((m, idx) => {
              const [, mm] = m.month.split("-");
              const isLatest = idx === d.monthly.length - 1;
              return (
                <div key={m.month} className="flex flex-1 flex-col items-center gap-1.5">
                  <span className={`text-[11px] ${isLatest ? "font-semibold text-terracotta-700" : "text-muted"}`}>
                    ฿{Math.round(m.revenue / 100_000).toLocaleString()}k
                  </span>
                  <div
                    className={`w-full rounded-t-full transition-all ${isLatest ? "bg-gradient-to-t from-terracotta to-[#eb9373]" : "bg-gradient-to-t from-emerald to-sage"}`}
                    style={{ height: `${Math.max(8, (m.revenue / maxMonth) * 140)}px` }}
                  />
                  <span className={`text-xs ${isLatest ? "font-semibold text-charcoal" : ""}`}>{TH_MONTH[Number(mm) - 1]}</span>
                </div>
              );
            })}
          </div>
        </section>

        <section className="card">
          <h2 className="mb-1 font-semibold">Customer Retention</h2>
          <p className="font-display text-5xl text-emerald">{formatPercent(d.retention)}</p>
          <p className="mt-2 text-xs text-muted">
            ลูกค้าที่มาในช่วงก่อนหน้า ({formatNumber(d.retentionBase)} ราย) และกลับมาอีกในช่วงนี้
          </p>
          <div className="mt-5 space-y-2 border-t border-line pt-4">
            <p className="label">Member Revenue Share</p>
            {d.memberRevenueShare !== null ? (
              <>
                <p className="font-display text-3xl text-emerald">{formatPercent(d.memberRevenueShare)}</p>
                <p className="text-xs text-muted">
                  จากยอดขายรวม {formatBaht(d.totalRevenueSatang)} (รวมบิล Walk-in จาก POS)
                </p>
              </>
            ) : (
              <p className="text-sm text-muted">พร้อมคำนวณอัตโนมัติเมื่อเริ่มส่งบิล Walk-in ผ่าน POS API (<code className="font-mono text-xs">/api/v1/transactions</code>)</p>
            )}
          </div>
        </section>

        {canAll && (
          <section className="card">
            <h2 className="mb-4 font-semibold">Customer Revenue by Branch</h2>
            <div className="space-y-4">
              {d.byBranch.map((b) => (
                <div key={b.name}>
                  <div className="mb-1 flex justify-between text-sm"><span>{b.name}</span><span className="font-medium">{formatBaht(b.revenue)}</span></div>
                  <div className="h-2.5 rounded-full bg-ivory"><div className="h-2.5 rounded-full bg-champagne-700" style={{ width: `${(b.revenue / maxBranch) * 100}%` }} /></div>
                  <p className="mt-1 text-[11px] text-muted">{b.bills} บิล · {b.customers} สมาชิก</p>
                </div>
              ))}
            </div>
          </section>
        )}

        <section className="card">
          <h2 className="mb-4 font-semibold">Customer Segments</h2>
          <div className="space-y-2">
            {d.segments.map((s) => (
              <Link key={s.key} href={`/customers?segment=${s.key}`} className="group block">
                <div className="flex justify-between text-xs"><span className="group-hover:underline">{s.label} · {s.th}</span><span>{s.count}</span></div>
                <div className="h-1.5 rounded-full bg-ivory"><div className="h-1.5 rounded-full bg-emerald" style={{ width: `${(s.count / maxSeg) * 100}%` }} /></div>
              </Link>
            ))}
          </div>
        </section>

        <section className="card">
          <h2 className="mb-3 font-semibold">At-Risk ที่มูลค่าสูง</h2>
          <p className="mb-3 text-xs text-muted">ไม่ได้กลับมา 45–90 วัน · ตัวเลือกสำหรับ Welcome Back (ยังไม่ส่งข้อความจริง)</p>
          <ul className="space-y-2 text-sm">
            {d.atRisk.map((c) => (
              <li key={c.id} className="flex justify-between gap-2">
                <Link href={`/customers/${c.id}`} className="truncate hover:underline">{fullName(c)}</Link>
                <span className="shrink-0 text-muted">{formatBaht(c.totalSatang)}</span>
              </li>
            ))}
            {d.atRisk.length === 0 && <li className="text-muted">ไม่มี</li>}
          </ul>
        </section>
      </div>

      {!isProductionMode && (
        <p className="text-center text-xs text-muted">
          ข้อมูลจำลองทั้งหมด · นิยาม KPI ตาม Spec §11 · ต้องยืนยันนิยามและช่วงเวลาให้ตรงกันก่อนใช้งานจริง
        </p>
      )}
    </div>
  );
}

function Kpi({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="card">
      <p className="label">{label}</p>
      <p className="font-display text-3xl leading-tight">{value}</p>
      <p className="mt-1 text-[11px] text-muted">{hint}</p>
    </div>
  );
}
