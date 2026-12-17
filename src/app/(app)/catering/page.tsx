import { asc, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { branches, corporateAccounts, EVENT_LEAD_STATUSES, eventLeads } from "@/db/schema";
import { requirePagePermission } from "@/lib/session";
import { displayPhone, formatBaht, formatDate, formatPercent } from "@/lib/format";
import { cateringWinRate, EVENT_STATUS_LABEL, EVENT_TYPE_LABEL } from "@/lib/spec-modules";
import { CreateCorporateForm, CreateEventLeadForm } from "./forms";
import { updateEventLeadStatusAction } from "./actions";

const STATUS_CHIP: Record<string, string> = {
  new: "bg-ivory text-charcoal",
  quoted: "bg-champagne-100 text-champagne-700",
  negotiating: "bg-terracotta-100 text-terracotta-700",
  won: "bg-success/10 text-success",
  lost: "bg-danger/10 text-danger",
};

export default async function CateringPage() {
  const user = await requirePagePermission("catering.manage");
  const allBranches = await db.select({ id: branches.id, name: branches.name }).from(branches).orderBy(asc(branches.id));
  const corporates = await db.select().from(corporateAccounts).orderBy(desc(corporateAccounts.createdAt));
  const leads = await db
    .select({
      lead: eventLeads,
      companyName: corporateAccounts.companyName,
    })
    .from(eventLeads)
    .leftJoin(corporateAccounts, eq(corporateAccounts.id, eventLeads.corporateAccountId))
    .orderBy(desc(eventLeads.createdAt))
    .limit(100);

  const won = leads.filter((l) => l.lead.status === "won");
  const lost = leads.filter((l) => l.lead.status === "lost");
  const openPipelineSatang = leads
    .filter((l) => l.lead.status !== "won" && l.lead.status !== "lost")
    .reduce((sum, l) => sum + l.lead.estimatedValueSatang, 0);
  const wonRevenueSatang = won.reduce((sum, l) => sum + l.lead.estimatedValueSatang, 0);
  const winRate = cateringWinRate(won.length, lost.length);

  return (
    <div className="space-y-6">
      <header>
        <p className="text-xs tracking-[0.2em] text-champagne-700 uppercase">CRM-06 Catering &amp; Corporate Events</p>
        <h1 className="font-display text-3xl">Catering &amp; Event Pipeline</h1>
        <p className="text-sm text-muted">
          ติดตามลูกค้าองค์กร, Corporate Lunch Box, Private Events และ Catering Win Rate · รองรับรับลีดผ่าน `POST /api/v1/events/leads`
        </p>
      </header>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="card">
          <p className="label">Active Pipeline</p>
          <p className="font-display text-3xl">{formatBaht(openPipelineSatang)}</p>
          <p className="mt-1 text-xs text-muted">{leads.length - won.length - lost.length} งานที่กำลังติดตาม</p>
        </div>
        <div className="card">
          <p className="label">Won Revenue</p>
          <p className="font-display text-3xl text-emerald">{formatBaht(wonRevenueSatang)}</p>
          <p className="mt-1 text-xs text-muted">ปิดการขายแล้ว {won.length} งาน</p>
        </div>
        <div className="card">
          <p className="label">Catering Win Rate</p>
          <p className="font-display text-3xl text-terracotta-700">{formatPercent(winRate)}</p>
          <p className="mt-1 text-xs text-muted">Won {won.length} / Closed {won.length + lost.length}</p>
        </div>
        <div className="card">
          <p className="label">Corporate Accounts</p>
          <p className="font-display text-3xl">{corporates.length}</p>
          <p className="mt-1 text-xs text-muted">ฐานลูกค้าองค์กร</p>
        </div>
      </div>

      <section className="card">
        <h2 className="mb-3 font-semibold">บันทึกลีดงานจัดเลี้ยงใหม่</h2>
        <CreateEventLeadForm branches={allBranches} corporates={corporates} lockedBranchId={user.branchId} />
      </section>

      <CreateCorporateForm />

      <section className="card overflow-x-auto p-0">
        <h2 className="px-5 pt-5 pb-2 font-semibold">Event Pipeline ({leads.length})</h2>
        <table className="w-full min-w-[820px]">
          <thead>
            <tr>
              <th className="th">งาน / ประเภท</th>
              <th className="th">ลูกค้า / องค์กร</th>
              <th className="th">วันจัดงาน / แขก</th>
              <th className="th text-right">มูลค่าประเมิน</th>
              <th className="th">สถานะ Pipeline</th>
            </tr>
          </thead>
          <tbody>
            {leads.map(({ lead, companyName }) => (
              <tr key={lead.id}>
                <td className="td">
                  <p className="font-medium">{lead.title}</p>
                  <p className="text-xs text-muted">{EVENT_TYPE_LABEL[lead.eventType]}</p>
                </td>
                <td className="td text-xs">
                  <p className="font-medium text-charcoal">{companyName ?? lead.contactName}</p>
                  <p className="text-muted">{lead.contactName} · {displayPhone(lead.phone)}</p>
                </td>
                <td className="td text-xs">
                  <p>{formatDate(lead.eventDate)}</p>
                  <p className="text-muted">{lead.guests ? `${lead.guests} ท่าน` : "ยังไม่ระบุจำนวน"}</p>
                </td>
                <td className="td text-right font-semibold">{formatBaht(lead.estimatedValueSatang)}</td>
                <td className="td">
                  <form action={updateEventLeadStatusAction} className="flex items-center gap-1.5">
                    <input type="hidden" name="id" value={lead.id} />
                    <span className={`chip ${STATUS_CHIP[lead.status] ?? ""}`}>{EVENT_STATUS_LABEL[lead.status]}</span>
                    <select name="status" defaultValue={lead.status} className="input w-auto py-1 text-xs">
                      {EVENT_LEAD_STATUSES.map((st) => (
                        <option key={st} value={st}>{EVENT_STATUS_LABEL[st]}</option>
                      ))}
                    </select>
                    <button className="btn-ghost px-2 py-1 text-xs">อัปเดต</button>
                  </form>
                </td>
              </tr>
            ))}
            {leads.length === 0 && (
              <tr><td colSpan={5} className="td py-8 text-center text-muted">ยังไม่มีลีดงานจัดเลี้ยง</td></tr>
            )}
          </tbody>
        </table>
      </section>
    </div>
  );
}
