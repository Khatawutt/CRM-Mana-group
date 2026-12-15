import Link from "next/link";
import { requirePagePermission } from "@/lib/session";
import { can } from "@/lib/permissions";
import { getTierReview, type TierReviewMember } from "@/lib/tier-review";
import { REVIEW_HORIZON_DAYS } from "@/lib/membership";
import { formatBaht, formatDate, fullName } from "@/lib/format";
import { ApplyForm, type ChangeRow } from "./apply-form";

const DAY = 86_400_000;
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

export default async function TierReviewPage({ searchParams }: PageProps<"/membership/review">) {
  const user = await requirePagePermission("tier.review");
  const sp = await searchParams;
  const today = new Date();
  // Optional "what if we review on this date" for planning. Only today's review can be applied.
  const raw = typeof sp.asOf === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.asOf) ? new Date(`${sp.asOf}T23:59:59+07:00`) : null;
  const simulated = raw && raw.getTime() > today.getTime() + DAY / 2 && raw.getTime() < today.getTime() + 400 * DAY ? raw : null;
  const review = await getTierReview({ asOf: simulated ?? today });
  const tab = sp.tab === "risk" ? "risk" : "changes";
  const canApply = can(user.role, "settings.manage") && !simulated;
  const q = (t: string) => `/membership/review?tab=${t}${simulated ? `&asOf=${isoDay(simulated)}` : ""}`;

  const changes: ChangeRow[] = [...review.downgrades, ...review.upgrades].map((m) => ({
    customerId: m.customerId, fromTierId: m.current.id, toTierId: m.target.id,
    code: m.code, name: fullName(m), from: m.current.name, to: m.target.name,
    spend: formatBaht(m.spendNow), lastVisit: formatDate(m.lastVisitAt), up: m.move === "up",
  }));

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <Link href="/membership" className="text-xs text-muted hover:underline">← Membership</Link>
          <h1 className="font-display text-3xl">ทบทวนระดับสมาชิก</h1>
          <p className="text-sm text-muted">
            คำนวณจากยอดใช้จ่ายสุทธิภายใน 2 ปี ณ {formatDate(review.asOf)} · ระดับจะไม่ลดเองอัตโนมัติ ต้องให้ BOM อนุมัติ
          </p>
        </div>
        <form className="flex items-end gap-2 text-sm" action="/membership/review">
          <input type="hidden" name="tab" value={tab} />
          <label>
            <span className="label">จำลองวันทบทวน</span>
            <input type="date" name="asOf" className="input" defaultValue={simulated ? isoDay(simulated) : ""} min={isoDay(new Date(today.getTime() + DAY))} />
          </label>
          <button className="btn-ghost">ดู</button>
          {simulated && <Link href={q(tab).replace(/&asOf=[^&]+/, "")} className="btn-ghost">วันนี้</Link>}
        </form>
      </header>

      {simulated && (
        <p className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900">
          โหมดจำลอง: แสดงผลถ้าทบทวนวันที่ {formatDate(simulated)} โดยถือว่าไม่มียอดใหม่เพิ่ม · บันทึกจริงได้เฉพาะการทบทวนวันนี้
        </p>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Summary label="ลดระดับ (ยอด 2 ปีไม่ถึงเกณฑ์)" value={review.downgrades.length} tone="text-danger" />
        <Summary label="ขึ้นระดับ (ยังไม่ได้ปรับ)" value={review.upgrades.length} tone="text-success" />
        <Summary label={`เสี่ยงลดระดับใน ${REVIEW_HORIZON_DAYS} วัน`} value={review.atRisk.length} tone="text-amber-700" />
      </div>

      <div className="flex gap-1 rounded-xl bg-white p-1 text-sm sm:w-fit">
        <Link href={q("changes")} className={`rounded-lg px-4 py-2 ${tab === "changes" ? "bg-emerald text-ivory" : ""}`}>รายการปรับระดับ ({changes.length})</Link>
        <Link href={q("risk")} className={`rounded-lg px-4 py-2 ${tab === "risk" ? "bg-emerald text-ivory" : ""}`}>เสี่ยงลดระดับ ({review.atRisk.length})</Link>
      </div>

      {tab === "changes" ? (
        <section className="card p-0 pt-4">
          <ApplyForm key={simulated ? isoDay(simulated) : "today"} rows={changes} canApply={canApply}
            note={!can(user.role, "settings.manage") ? "เฉพาะ BOM ที่อนุมัติการปรับระดับได้" : undefined} />
        </section>
      ) : (
        <RiskTable members={review.atRisk} horizon={review.horizon} />
      )}

      <section className="card text-sm text-muted">
        <h2 className="mb-2 font-semibold text-charcoal">หลักการ</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>ระดับ = ยอดใช้จ่ายสุทธิย้อนหลัง 2 ปี (730 วัน) ตามโปสเตอร์ · ขึ้นระดับทันทีเมื่อบันทึกบิล</li>
          <li>ยอดที่เก่ากว่า 2 ปีจะหลุดออกจากการคำนวณ ทำให้บางคนต้องลดระดับ รายการนี้รอ BOM อนุมัติก่อนเสมอ</li>
          <li>ก่อนบันทึก ระบบคำนวณซ้ำอีกครั้ง ถ้าลูกค้ามียอดใหม่ระหว่างนั้น รายการจะถูกข้ามและไม่ลดระดับผิด</li>
          <li>&ldquo;เสี่ยงลดระดับ&rdquo; คือคนที่ยังอยู่ระดับเดิมวันนี้ แต่ยอดบางส่วนจะหลุดภายใน {REVIEW_HORIZON_DAYS} วัน ใช้ชวนกลับมาใช้บริการ (ยังไม่ส่งข้อความจริง)</li>
          <li>ทุกการปรับระดับบันทึก Audit Log ทั้งรายคนและทั้งรอบ</li>
        </ul>
      </section>
    </div>
  );
}

function Summary({ label, value, tone }: { label: string; value: number; tone: string }) {
  return (
    <div className="card">
      <p className="label">{label}</p>
      <p className={`font-display text-3xl ${tone}`}>{value.toLocaleString()}</p>
    </div>
  );
}

function RiskTable({ members, horizon }: { members: TierReviewMember[]; horizon: Date }) {
  return (
    <section className="card overflow-x-auto p-0">
      <p className="px-5 pt-5 pb-2 text-sm text-muted">ต้องใช้จ่ายเพิ่มภายใน {formatDate(horizon)} เพื่อรักษาระดับ (เรียงจากใกล้ถึงเกณฑ์ที่สุด)</p>
      <table className="w-full min-w-[720px]">
        <thead>
          <tr>
            <th className="th">สมาชิก</th><th className="th">ระดับวันนี้</th><th className="th">ถ้าไม่มาจะเหลือ</th>
            <th className="th text-right">ยอด 2 ปีวันนี้</th><th className="th text-right">ต้องใช้จ่ายเพิ่ม</th><th className="th">มาล่าสุด</th>
          </tr>
        </thead>
        <tbody>
          {members.map((m) => (
            <tr key={m.customerId}>
              <td className="td"><a href={`/customers/${m.customerId}`} className="hover:underline"><span className="font-mono text-xs text-muted">{m.code}</span> {fullName(m)}</a></td>
              <td className="td">{m.target.name}</td>
              <td className="td text-amber-700">▼ {m.dropsTo?.name}</td>
              <td className="td text-right">{formatBaht(m.spendNow)}</td>
              <td className="td text-right font-medium">{formatBaht(m.keepGapSatang)}</td>
              <td className="td text-xs">{formatDate(m.lastVisitAt)}</td>
            </tr>
          ))}
          {members.length === 0 && <tr><td colSpan={6} className="td py-8 text-center text-muted">ไม่มีสมาชิกที่เสี่ยงลดระดับ</td></tr>}
        </tbody>
      </table>
    </section>
  );
}
