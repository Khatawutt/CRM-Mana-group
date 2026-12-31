import { desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { campaigns, coupons } from "@/db/schema";
import { requirePagePermission } from "@/lib/session";
import { CAMPAIGN_TYPE_LABEL } from "@/lib/campaigns";
import { LEGACY_YEAR_END_CAMPAIGN, YEAR_END_CAMPAIGN } from "@/lib/year-end-coupon";
import { SEGMENTS } from "@/lib/segments";
import { formatDate } from "@/lib/format";
import { CreateCampaignForm, IssueCouponsForm } from "./forms";
import { toggleCampaignAction } from "./actions";

export default async function CampaignsPage() {
  await requirePagePermission("campaigns.manage");

  const list = await db
    .select({
      campaign: campaigns,
      issued: sql<number>`count(${coupons.id})::int`,
      used: sql<number>`count(${coupons.id}) filter (where ${coupons.status} = 'used')::int`,
    })
    .from(campaigns)
    .leftJoin(coupons, eq(coupons.campaignId, campaigns.id))
    .groupBy(campaigns.id)
    .orderBy(desc(campaigns.createdAt));

  const segLabel = (key: string | null) => {
    if (!key) return "ทุกกลุ่มลูกค้า";
    const found = SEGMENTS.find((s) => s.key === key);
    return found ? `${found.label} · ${found.th}` : key;
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs tracking-[0.2em] text-champagne-700 uppercase">CRM Campaigns &amp; Coupons</p>
          <h1 className="font-display text-3xl">แคมเปญ &amp; คูปอง</h1>
          <p className="text-sm text-muted">
            สร้างแคมเปญตาม Segment หรือวันเกิด และแจกคูปองให้ลูกค้าที่ยินยอมรับข่าวสารการตลาด (PDPA) · ใช้คูปองได้ที่หน้าแลกแต้ม
          </p>
        </div>
        <a href="/api/export/customers?marketingOnly=1" className="btn-ghost">
          Export รายชื่อยินยอม Marketing (CSV)
        </a>
      </header>

      <section className="card">
        <h2 className="mb-3 font-semibold">สร้างแคมเปญใหม่</h2>
        <CreateCampaignForm />
      </section>

      <section className="space-y-3">
        {list.map(({ campaign: c, issued, used }) => (
          <article key={c.id} className={`card flex flex-wrap items-start justify-between gap-4 ${c.active ? "" : "opacity-65"}`}>
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs tracking-wider text-champagne-700">{c.code}</span>
                <span className="chip bg-emerald-50 text-emerald">{CAMPAIGN_TYPE_LABEL[c.type]}</span>
                <span className="chip bg-ivory text-charcoal">{segLabel(c.targetSegment)}</span>
                <span className={`chip ${c.active ? "bg-success/10 text-success" : "bg-ivory text-muted"}`}>
                  {c.active ? "เปิดใช้งาน" : "ปิดใช้งาน"}
                </span>
              </div>
              <h3 className="font-display text-xl">{c.name}</h3>
              <p className="text-sm font-medium text-emerald">{c.discountText}</p>
              {c.description && <p className="text-xs text-muted">{c.description}</p>}
              <p className="text-xs text-muted">
                ช่วงเวลา: {c.startsAt ? formatDate(c.startsAt) : "ทันที"} – {c.endsAt ? formatDate(c.endsAt) : "ไม่มีวันหมดเขต"} · แจกแล้ว{" "}
                <strong>{issued}</strong> ใบ · ใช้แล้ว <strong>{used}</strong> ใบ
              </p>
            </div>
            <div className="flex flex-col items-end gap-2">
              {c.code === LEGACY_YEAR_END_CAMPAIGN ? <span className="text-xs text-muted">ฉบับ Garden ไม่ได้เปิดใช้</span> : c.code === YEAR_END_CAMPAIGN ? (
                  <span className="text-xs text-muted">แจกอัตโนมัติทุกยอด 2,026 บาท จากบิลรัชโยธิน วันที่ 31 ธ.ค. 2569 เท่านั้น</span>
                ) : <IssueCouponsForm campaignId={c.id} disabled={!c.active} />}
              <div className="flex gap-2">
                {c.targetSegment && (
                  <a
                    href={`/api/export/customers?segment=${encodeURIComponent(c.targetSegment)}&marketingOnly=1`}
                    className="btn-ghost px-3 py-1 text-xs"
                  >
                    Export กลุ่มนี้
                  </a>
                )}
                {(c.code !== LEGACY_YEAR_END_CAMPAIGN || c.active) && <form action={toggleCampaignAction}>
                  <input type="hidden" name="campaignId" value={c.id} />
                  <input type="hidden" name="active" value={String(!c.active)} />
                  <button className="btn-ghost px-3 py-1 text-xs">{c.active ? "ปิดแคมเปญ" : "เปิดแคมเปญ"}</button>
                </form>}
              </div>
            </div>
          </article>
        ))}
        {list.length === 0 && <p className="card text-center text-sm text-muted">ยังไม่มีแคมเปญ</p>}
      </section>
    </div>
  );
}
