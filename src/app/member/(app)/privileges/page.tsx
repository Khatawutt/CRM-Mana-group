import { notFound } from "next/navigation";
import { and, asc, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { campaigns, coupons, rewards } from "@/db/schema";
import { requireMember } from "@/lib/member-session";
import { getMemberOverview } from "@/lib/member-data";
import { bangkokToday } from "@/lib/membership";
import { couponBlocker } from "@/lib/campaigns";
import { YEAR_END_CAMPAIGN, YEAR_END_REDEEM_FROM } from "@/lib/year-end-coupon";
import { formatBaht, formatDate } from "@/lib/format";
import { isPointsTestPhase } from "@/lib/points-campaign";
import { PointsCampaignBanner } from "@/components/points-campaign-banner";

const TIER_CARD: Record<string, string> = {
  LAVENDER: "bg-gradient-to-br from-white to-[#e7e7e4] text-emerald",
  OLIVE: "bg-gradient-to-br from-[#f6dcae] to-[#e9bf7f] text-emerald",
  SAGE: "bg-gradient-to-br from-[#1e3b33] to-[#102d25] text-champagne",
};

export default async function PrivilegesPage() {
  const me = await requireMember();
  const d = await getMemberOverview(me.id);
  if (!d) notFound();
  const menu = await db.select().from(rewards).where(eq(rewards.active, true)).orderBy(asc(rewards.rank));
  const today = bangkokToday();
  const myCoupons = (
    await db
      .select({
        id: coupons.id,
        code: coupons.code,
        status: coupons.status,
        expiresAt: coupons.expiresAt,
        campaignName: campaigns.name,
        campaignCode: campaigns.code,
        discountText: campaigns.discountText,
      })
      .from(coupons)
      .innerJoin(campaigns, eq(campaigns.id, coupons.campaignId))
      .where(and(eq(coupons.customerId, me.id), eq(coupons.status, "active")))
      .orderBy(desc(coupons.createdAt))
  ).filter((c) => !couponBlocker(c, today));
  const pts = d.stats.points;
  const testingPoints = isPointsTestPhase();

  return (
    <main className="px-5 pt-6">
      <p className="text-[11px] tracking-[0.3em] text-champagne-700">MANA PRIVILEGES</p>
      <h1 className="font-display text-3xl">แลกแต้ม &amp; สิทธิพิเศษ</h1>

      <div className="mt-4 flex items-center justify-between rounded-2xl bg-emerald px-5 py-4 text-ivory">
        <div>
          <p className="text-[11px] text-champagne">{testingPoints ? "แต้มของคุณ (ช่วงทดสอบ)" : "แต้มของคุณ"}</p>
          <p className="font-display text-3xl leading-none">{pts.toLocaleString()}</p>
        </div>
        <p className="max-w-[55%] text-right text-[11px] text-ivory/75">ทุกการใช้จ่าย 25 บาท สะสมได้ 1 คะแนน</p>
      </div>

      <PointsCampaignBanner variant="member" className="mt-4" />

      {myCoupons.length > 0 && (
        <section className="mt-6">
          <h2 className="font-semibold">คูปองของคุณ ({myCoupons.length})</h2>
          <p className="text-xs text-muted">แสดงบัตรสมาชิกให้พนักงานกดใช้สิทธิ์ที่หน้าร้าน</p>
          <ul className="mt-3 space-y-2.5">
            {myCoupons.map((c) => (
              <li key={c.id} className="rounded-2xl border border-champagne bg-champagne-100/70 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-mono text-[11px] tracking-widest text-champagne-700">{c.code}</p>
                    <p className="font-semibold text-emerald">{c.campaignName}</p>
                    <p className="text-sm">{c.discountText}</p>
                  </div>
                  <span className="chip bg-emerald text-ivory">{c.campaignCode === YEAR_END_CAMPAIGN && today < YEAR_END_REDEEM_FROM ? "ใช้ได้ 1 ม.ค." : "ใช้ได้"}</span>
                </div>
                {c.expiresAt && <p className="mt-1.5 text-[11px] text-muted">หมดเขต {formatDate(c.expiresAt)}</p>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Redemption menu (from poster) */}
      <h2 className="mt-6 font-semibold">รับสิทธิแลกซื้อ</h2>
      <p className="text-xs text-muted">
        แจ้งพนักงานพร้อมแสดง QR บัตรสมาชิก · หมดเขต {formatDate(menu[0]?.validUntil ?? null)}
      </p>
      <ul className="mt-3 space-y-3">
        {menu.map((r) => {
          const ok = pts >= r.pointsCost;
          return (
            <li key={r.id} className={`flex items-center gap-4 rounded-2xl border bg-white p-4 shadow-xs transition ${ok ? "border-terracotta/50" : "border-line"}`}>
              <div className={`flex h-16 w-16 shrink-0 flex-col items-center justify-center rounded-full ${ok ? "bg-gradient-to-br from-terracotta to-terracotta-700 text-white shadow-sm" : "bg-ivory text-muted"}`}>
                <span className="text-[10px] leading-none">เหลือเพียง</span>
                <span className="font-display text-2xl leading-none">{r.memberPriceSatang / 100}.-</span>
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold tracking-wide text-champagne-700">{r.pointsCost} POINT</p>
                <p className="font-medium leading-tight">{r.name}</p>
                {r.normalPriceSatang && <p className="text-xs text-muted">จากราคาปกติ {formatBaht(r.normalPriceSatang)}</p>}
              </div>
              <span className={`chip shrink-0 ${ok ? "bg-terracotta-100 text-terracotta-700" : "bg-ivory text-muted"}`}>
                {ok ? "แลกได้" : `ขาด ${r.pointsCost - pts}`}
              </span>
            </li>
          );
        })}
      </ul>

      {/* Tiers */}
      <h2 className="mt-8 font-semibold">ระดับสมาชิก</h2>
      <p className="text-xs text-muted">คิดจากยอดใช้จ่ายภายใน 2 ปี</p>
      <div className="mt-3 grid grid-cols-3 gap-2">
        {d.tiers.map((t) => {
          const mine = t.id === d.current.id;
          return (
            <div key={t.id} className={`rounded-xl p-3 text-center ${TIER_CARD[t.code] ?? "bg-white"} ${mine ? "ring-2 ring-champagne-700" : "ring-1 ring-line"}`}>
              <p className="font-display text-lg tracking-wide">{t.name}</p>
              <p className="text-[10px] opacity-80">{t.subtitle?.replace("ยอดใช้จ่าย ", "").replace(" ภายใน 2 ปี", "")}</p>
              {mine && <p className="mt-1 text-[10px] font-semibold">ระดับของคุณ</p>}
            </div>
          );
        })}
      </div>

      <p className="mt-8 text-center text-[11px] text-muted">* เงื่อนไขเป็นไปตามที่บริษัทกำหนดเท่านั้น</p>
    </main>
  );
}
