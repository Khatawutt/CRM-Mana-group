import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/db";
import { and, eq } from "drizzle-orm";
import { bangkokToday } from "@/lib/membership";
import { YEAR_END_CAMPAIGN, YEAR_END_ISSUE_DAY } from "@/lib/year-end-coupon";
import { branches as branchTable, campaigns } from "@/db/schema";
import { requirePagePermission } from "@/lib/session";
import { can } from "@/lib/permissions";
import { getCustomer } from "@/lib/customers";
import { displayPhone, formatBaht, formatDate, formatDateTime, fullName, maskPhone } from "@/lib/format";
import { SegmentChip, TierChip } from "@/components/chips";
import { PointsCampaignBanner } from "@/components/points-campaign-banner";
import { removeCustomerTagAction, setMarketingConsentAction } from "../actions";
import { AddNoteForm, AddTagForm, AdjustPointsForm, RecordVisitForm, RequestAdjustPointsForm } from "./forms";
import { RedeemForm } from "../../redeem/forms";
import { rewardOptions } from "@/lib/redemption";

const ENTRY_LABEL: Record<string, string> = { earn: "ได้รับ", redeem: "แลก", adjust: "ปรับ", expire: "หมดอายุ", reverse: "คืน" };
const RES_STATUS: Record<string, string> = { pending: "รอยืนยัน", confirmed: "ยืนยันแล้ว", seated: "เข้าใช้บริการ", completed: "เสร็จสิ้น", cancelled: "ยกเลิก", no_show: "ไม่มาตามนัด" };

export default async function CustomerPage({ params, searchParams }: PageProps<"/customers/[id]">) {
  const user = await requirePagePermission("customer.search");
  const { id } = await params;
  const sp = await searchParams;
  const data = await getCustomer(Number(id));
  if (!data) notFound();
  const { customer: c, membership, stats, segment, consents } = data;
  const branchList = await db.select({ id: branchTable.id, name: branchTable.name }).from(branchTable);
  const [yearEndCampaign] = bangkokToday() === YEAR_END_ISSUE_DAY
    ? await db.select({ id: campaigns.id }).from(campaigns).where(and(eq(campaigns.code, YEAR_END_CAMPAIGN), eq(campaigns.active, true))).limit(1)
    : [];
  const ratchId = (await db.select({ id: branchTable.id }).from(branchTable).where(eq(branchTable.code, "RATCHAYOTHIN")).limit(1))[0]?.id;
  const yearEndEnabled = !!yearEndCampaign && !!ratchId && (!user.branchId || user.branchId === ratchId);
  const bName = (bid: number | null) => branchList.find((b) => b.id === bid)?.name ?? "—";
  const full = can(user.role, "customer.viewFull");
  const marketingOn = consents.marketing?.granted ?? false;
  const redeemOptions = can(user.role, "points.redeem") ? await rewardOptions(stats.points) : [];

  return (
    <div className="space-y-6">
      {sp.created && <p className="rounded-lg bg-success/10 px-4 py-2 text-sm text-success">✓ สมัครสมาชิกเรียบร้อย รหัสสมาชิก {c.code}</p>}
      {sp.updated && <p className="rounded-lg bg-success/10 px-4 py-2 text-sm text-success">✓ บันทึกการแก้ไขแล้ว</p>}

      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="font-mono text-xs tracking-widest text-champagne-700">{c.code}</p>
          <h1 className="font-display text-3xl">{fullName(c)}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <TierChip code={membership?.tier.code ?? null} name={membership?.tier.name ?? null} />
            <SegmentChip segment={segment} />
            {c.isCorporate && <span className="chip bg-indigo-50 text-indigo-800">{c.companyName ?? "Corporate"}</span>}
            {data.tags.map((t) => (
              <span key={t.id} className="chip inline-flex items-center gap-1 bg-ivory text-emerald border border-line">
                #{t.tag}
                {can(user.role, "customer.edit") && (
                  <form action={removeCustomerTagAction} className="inline">
                    <input type="hidden" name="tagId" value={t.id} />
                    <input type="hidden" name="customerId" value={c.id} />
                    <button type="submit" title="ลบแท็ก" className="ml-0.5 text-muted hover:text-danger">×</button>
                  </form>
                )}
              </span>
            ))}
          </div>
        </div>
        {can(user.role, "customer.edit") && <Link href={`/customers/${c.id}/edit`} className="btn-ghost">แก้ไขข้อมูล</Link>}
      </header>

      {c.dietaryInfo && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          ⚠ ข้อมูลแพ้อาหาร: <strong>{c.dietaryInfo}</strong>
        </div>
      )}

      <PointsCampaignBanner variant="staff" />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="แต้มคงเหลือ" value={stats.points.toLocaleString()} />
        <Stat label="จำนวนครั้งที่มา" value={String(stats.visits)} />
        {full ? (
          <>
            <Stat label="ยอดใช้จ่ายสะสม" value={formatBaht(stats.totalSatang)} />
            <Stat label="เฉลี่ยต่อครั้ง" value={formatBaht(stats.avgSatang)} />
          </>
        ) : (
          <Stat label="มาล่าสุด" value={formatDate(stats.lastVisitAt)} />
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <section className="card">
            <h2 className="mb-3 font-semibold">ข้อมูลลูกค้า</h2>
            <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
              <Info k="เบอร์โทร" v={full ? displayPhone(c.phone) : maskPhone(c.phone)} />
              <Info k="LINE" v={full ? c.lineId : c.lineId ? "มี" : null} />
              {full && <Info k="อีเมล" v={c.email} />}
              <Info k="วันเกิด" v={c.birthday ? formatDate(c.birthday).replace(/\s\d{4}$/, "") : null} />
              <Info k="สาขาประจำ" v={bName(c.preferredBranchId)} />
              <Info k="เมนูโปรด" v={c.favoriteMenu} />
              <Info k="มาล่าสุด" v={formatDate(stats.lastVisitAt)} />
              <Info k="สมัครเมื่อ" v={`${formatDate(c.createdAt)} · ${bName(c.registeredBranchId)}`} />
              {full && <Info k="ยอดภายใน 2 ปี (ใช้คิดระดับ)" v={formatBaht(stats.tierSpendSatang)} />}
              <Info k="ช่องทาง" v={c.source} />
            </dl>
          </section>

          <section className="card overflow-x-auto p-0">
            <h2 className="px-5 pt-5 pb-2 font-semibold">ประวัติการใช้บริการ</h2>
            <table className="w-full min-w-[520px]">
              <thead><tr><th className="th">วันที่</th><th className="th">สาขา</th><th className="th">บิล</th><th className="th text-right">คน</th>{full && <th className="th text-right">ยอด</th>}</tr></thead>
              <tbody>
                {data.transactions.map((t) => (
                  <tr key={t.id}>
                    <td className="td text-xs">{formatDateTime(t.occurredAt)}</td>
                    <td className="td">{bName(t.branchId).replace("MANA ", "")}</td>
                    <td className="td font-mono text-xs">{t.billNo}</td>
                    <td className="td text-right">{t.guests ?? "—"}</td>
                    {full && <td className="td text-right">{formatBaht(t.netAmountSatang)}</td>}
                  </tr>
                ))}
                {data.transactions.length === 0 && <tr><td colSpan={5} className="td py-6 text-center text-muted">ยังไม่มีการใช้บริการ</td></tr>}
              </tbody>
            </table>
          </section>

          <section className="card overflow-x-auto p-0">
            <h2 className="px-5 pt-5 pb-2 font-semibold">Points Ledger</h2>
            <table className="w-full min-w-[480px]">
              <thead><tr><th className="th">วันที่</th><th className="th">ประเภท</th><th className="th">รายละเอียด</th><th className="th text-right">แต้ม</th></tr></thead>
              <tbody>
                {data.ledger.map((l) => (
                  <tr key={l.id}>
                    <td className="td text-xs">{formatDateTime(l.createdAt)}</td>
                    <td className="td">{ENTRY_LABEL[l.type]}</td>
                    <td className="td text-xs">{l.reason}</td>
                    <td className={`td text-right font-medium ${l.points < 0 ? "text-danger" : "text-success"}`}>{l.points > 0 ? "+" : ""}{l.points}</td>
                  </tr>
                ))}
                {data.ledger.length === 0 && <tr><td colSpan={4} className="td py-6 text-center text-muted">ยังไม่มีรายการแต้ม</td></tr>}
              </tbody>
            </table>
          </section>

          <section className="card overflow-x-auto p-0">
            <h2 className="px-5 pt-5 pb-2 font-semibold">ประวัติการจองโต๊ะ</h2>
            <table className="w-full min-w-[480px]">
              <thead><tr><th className="th">วันเวลาที่จอง</th><th className="th">สาขา</th><th className="th text-right">จำนวน</th><th className="th">สถานะ</th><th className="th">หมายเหตุ</th></tr></thead>
              <tbody>
                {data.reservations.map((r) => (
                  <tr key={r.id}>
                    <td className="td text-xs">{formatDateTime(r.reservedFor)}</td>
                    <td className="td">{bName(r.branchId).replace("MANA ", "")}</td>
                    <td className="td text-right">{r.partySize} ท่าน</td>
                    <td className="td text-xs">{RES_STATUS[r.status] ?? r.status}</td>
                    <td className="td text-xs text-muted">{r.note ?? "—"}</td>
                  </tr>
                ))}
                {data.reservations.length === 0 && <tr><td colSpan={5} className="td py-6 text-center text-muted">ยังไม่มีประวัติการจองโต๊ะ</td></tr>}
              </tbody>
            </table>
          </section>

          {full && (
            <section className="card space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-semibold">แท็กและบันทึกของทีม (Customer Tags &amp; Notes)</h2>
                <span className="text-xs text-muted">จำกัดสิทธิ์เฉพาะ Owner / BOM / Supervisor</span>
              </div>
              {can(user.role, "customer.edit") && (
                <div className="space-y-3 border-b border-line pb-4">
                  <AddTagForm customerId={c.id} />
                  <AddNoteForm customerId={c.id} />
                </div>
              )}
              <ul className="space-y-2.5 text-sm">
                {data.notes.map((n) => (
                  <li key={n.id} className="rounded-lg border border-line bg-ivory/60 px-3.5 py-2.5">
                    <p className="whitespace-pre-wrap text-charcoal">{n.note}</p>
                    <p className="mt-1 text-[11px] text-muted">
                      {n.authorName ?? "ทีมงาน"} · {formatDateTime(n.createdAt)}
                    </p>
                  </li>
                ))}
                {data.notes.length === 0 && <li className="text-xs text-muted">ยังไม่มีบันทึกสำหรับลูกค้าท่านนี้</li>}
              </ul>
            </section>
          )}
        </div>

        <div className="space-y-6">
          {can(user.role, "visit.record") && (
            <section className="card">
              <h2 className="mb-3 font-semibold">บันทึกการใช้บริการ</h2>
              <RecordVisitForm customerId={c.id} branches={branchList} lockedBranchId={user.branchId} yearEndEnabled={yearEndEnabled} />
            </section>
          )}

          {can(user.role, "points.redeem") && (
            <section className="card">
              <h2 className="mb-3 font-semibold">แลกแต้ม</h2>
              <RedeemForm customerId={c.id} rewards={redeemOptions} branches={branchList} lockedBranchId={user.branchId} />
            </section>
          )}

          <section className="card space-y-3">
            <h2 className="font-semibold">ความยินยอม (PDPA)</h2>
            <p className="text-sm">Privacy Notice: {consents.privacy?.granted ? `รับทราบแล้ว (${formatDate(consents.privacy.createdAt)})` : "ยังไม่มีบันทึก"}</p>
            <p className="text-sm">
              รับข่าวสารการตลาด:{" "}
              <strong className={marketingOn ? "text-success" : "text-muted"}>{marketingOn ? "ยินยอม" : "ไม่ยินยอม"}</strong>
              {consents.marketing && <span className="text-xs text-muted"> · {formatDate(consents.marketing.createdAt)}</span>}
            </p>
            {can(user.role, "customer.create") && (
              <form action={setMarketingConsentAction}>
                <input type="hidden" name="customerId" value={c.id} />
                <input type="hidden" name="granted" value={String(!marketingOn)} />
                <button className="btn-ghost w-full">{marketingOn ? "บันทึกการยกเลิกรับข่าวสาร" : "บันทึกการยินยอมรับข่าวสาร"}</button>
              </form>
            )}
          </section>

          {can(user.role, "points.adjust") ? (
            <section className="card">
              <h2 className="mb-3 font-semibold">ปรับแต้ม (BOM)</h2>
              <AdjustPointsForm customerId={c.id} />
            </section>
          ) : (
            can(user.role, "points.requestAdjust") && (
              <section className="card">
                <h2 className="mb-1 font-semibold">ขอปรับแต้ม (ส่ง BOM อนุมัติ)</h2>
                <p className="mb-3 text-xs text-muted">คำขอจะถูกส่งไปที่คิวอนุมัติของ BOM ก่อนมีผลใน Points Ledger</p>
                <RequestAdjustPointsForm customerId={c.id} />
              </section>
            )
          )}
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="card">
      <p className="label">{label}</p>
      <p className="font-display text-2xl">{value}</p>
    </div>
  );
}

function Info({ k, v }: { k: string; v: string | null | undefined }) {
  return (
    <div>
      <dt className="text-xs text-muted">{k}</dt>
      <dd>{v || "—"}</dd>
    </div>
  );
}
