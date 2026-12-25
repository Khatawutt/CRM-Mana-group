import Link from "next/link";
import { notFound } from "next/navigation";
import { requireMember } from "@/lib/member-session";
import { getMemberOverview, memberQrSvg } from "@/lib/member-data";
import { formatBaht, formatDate } from "@/lib/format";
import { isPointsTestPhase } from "@/lib/points-campaign";
import { PointsCampaignBanner } from "@/components/points-campaign-banner";

const CARD_STYLE: Record<string, string> = {
  LAVENDER: "from-white to-[#e7e7e4] text-emerald ring-1 ring-line",
  OLIVE: "from-[#f6dcae] to-[#e9bf7f] text-emerald",
  SAGE: "from-[#1e3b33] to-[#102d25] text-champagne",
};

export default async function MemberHome({ searchParams }: PageProps<"/member">) {
  const me = await requireMember();
  const sp = await searchParams;
  const d = await getMemberOverview(me.id);
  if (!d) notFound();
  const qr = await memberQrSvg(me.code);
  const greeting = me.nickname || me.firstName;
  const testingPoints = isPointsTestPhase();

  return (
    <main className="px-5 pt-6">
      {sp.welcome && (
        <p className="mb-4 rounded-xl bg-success/10 px-4 py-3 text-sm text-success">
          ยินดีต้อนรับสู่ MANA Membership 🎉 แสดง QR ให้พนักงานทุกครั้งเพื่อสะสมแต้ม
        </p>
      )}
      <p className="text-sm text-muted">สวัสดีคุณ{greeting}</p>
      <h1 className="font-display text-2xl">MANA Membership</h1>

      {/* Digital member card */}
      <section className={`mt-4 rounded-2xl bg-gradient-to-br p-5 shadow-lg ${CARD_STYLE[d.current.code] ?? CARD_STYLE.LAVENDER}`}>
        <div className="flex items-start justify-between">
          <div>
            <p className="text-[10px] tracking-[0.35em] opacity-80">MANA</p>
            <p className="font-display text-2xl tracking-wide">{d.current.name.replace("MANA ", "")}</p>
            <p className="text-[11px] opacity-75">{d.current.subtitle}</p>
          </div>
          <div className="text-right">
            <p className="text-[10px] tracking-widest opacity-75">
              {testingPoints ? "POINTS · ทดสอบ" : "POINTS"}
            </p>
            <p className="font-display text-3xl leading-none">{d.stats.points.toLocaleString()}</p>
          </div>
        </div>
        <div className="mt-6 flex items-end justify-between gap-4">
          <div>
            <p className="text-sm font-medium">{[me.firstName, me.lastName].filter(Boolean).join(" ")}</p>
            <p className="font-mono text-xs tracking-widest opacity-80">{me.code}</p>
          </div>
          <p className="text-[10px] opacity-70">สมาชิกตั้งแต่ {formatDate(d.membership?.joinedAt ?? me.createdAt)}</p>
        </div>
      </section>

      <PointsCampaignBanner variant="member" className="mt-4" />

      {/* Active Coupons Banner (Lifestyle Club highlight) */}
      {d.activeCoupons.length > 0 && (
        <Link
          href="/member/privileges"
          className="mt-4 block rounded-2xl border border-terracotta/30 bg-terracotta-100 px-5 py-4 text-charcoal transition hover:border-terracotta"
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-[11px] font-semibold tracking-wider text-terracotta-700 uppercase">
                คูปองพิเศษของคุณ ({d.activeCoupons.length} ใบ)
              </p>
              <p className="mt-0.5 text-sm font-semibold">{d.activeCoupons[0].campaignName}</p>
              <p className="text-xs text-muted">{d.activeCoupons[0].discountText}</p>
            </div>
            <span className="chip shrink-0 bg-terracotta text-white">ใช้สิทธิ์ →</span>
          </div>
        </Link>
      )}

      {/* QR for staff */}
      <section className="mt-4 rounded-2xl border border-line bg-white p-5 text-center shadow-xs">
        <p className="text-sm font-medium">แสดง QR นี้ให้พนักงานเพื่อสะสมแต้ม</p>
        <div className="mx-auto mt-4 h-44 w-44" dangerouslySetInnerHTML={{ __html: qr }} />
        <p className="mt-3 font-mono text-sm tracking-[0.25em]">{me.code}</p>
        <p className="mt-1 text-[11px] text-muted">ใช้ได้ทั้ง MANA Garden และ MANA Ratchayothin</p>
      </section>

      {/* Reward Goal Progress (Club-Luxury Gamified Hint) */}
      {d.nextReward && (
        <Link href="/member/privileges" className="mt-4 block rounded-2xl border border-line bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-emerald">
              {d.affordableCount > 0
                ? `แลกเมนูพิเศษได้แล้ว ${d.affordableCount} รายการ!`
                : `อีก ${Math.max(0, d.nextReward.pointsCost - d.stats.points)} แต้ม แลก ${d.nextReward.name}`}
            </span>
            <span className="font-semibold text-terracotta-700">ดูเมนู →</span>
          </div>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-ivory">
            <div
              className="h-full rounded-full bg-gradient-to-r from-sage to-terracotta"
              style={{ width: `${Math.min(100, Math.round((d.stats.points / Math.max(1, d.nextReward.pointsCost)) * 100))}%` }}
            />
          </div>
          <p className="mt-1.5 text-[11px] text-muted">
            เป้าหมายถัดไป: {d.nextReward.name} ({d.nextReward.pointsCost} แต้ม · แลกซื้อ {formatBaht(d.nextReward.memberPriceSatang)})
          </p>
        </Link>
      )}

      {d.keepTier && (
        <section className="mt-4 rounded-2xl border border-champagne bg-champagne-100 p-5 text-sm">
          <p className="font-medium">รักษาระดับ {d.keepTier.tier.name} ของคุณ</p>
          <p className="mt-1 text-xs text-charcoal/80">
            ใช้จ่ายอีก {formatBaht(d.keepTier.gapSatang)} ภายใน {formatDate(d.keepTier.by)} เพื่อคงระดับ {d.keepTier.tier.name}{" "}
            ไม่เช่นนั้นยอดบางส่วนจะเกิน 2 ปีและระดับอาจปรับเป็น {d.keepTier.dropsTo.name}
          </p>
        </section>
      )}

      {/* Tier progress */}
      <section className="mt-4 rounded-2xl border border-line bg-white p-5">
        {d.next ? (
          <>
            <div className="flex justify-between text-sm">
              <span>ระดับถัดไป: <strong>{d.next.name.replace("MANA ", "")}</strong></span>
              <span className="text-muted">{Math.round(d.progress * 100)}%</span>
            </div>
            <div className="mt-2 h-2 rounded-full bg-ivory">
              <div className="h-2 rounded-full bg-champagne-700" style={{ width: `${d.progress * 100}%` }} />
            </div>
            <p className="mt-2 text-xs text-muted">
              ใช้จ่ายอีก {formatBaht(d.toNextSatang)} ภายใน 2 ปี เพื่อเลื่อนเป็น {d.next.name}
            </p>
          </>
        ) : (
          <p className="text-sm">คุณอยู่ในระดับสูงสุด <strong>{d.current.name}</strong> ขอบคุณที่เป็นส่วนหนึ่งของ MANA</p>
        )}
      </section>

      <section className="mt-4 grid grid-cols-2 gap-3">
        <div className="rounded-2xl border border-line bg-white p-4">
          <p className="text-[11px] text-muted">มาใช้บริการ</p>
          <p className="font-display text-2xl">{d.stats.visits} ครั้ง</p>
        </div>
        <div className="rounded-2xl border border-line bg-white p-4">
          <p className="text-[11px] text-muted">มาล่าสุด</p>
          <p className="font-display text-xl">{formatDate(d.stats.lastVisitAt)}</p>
        </div>
      </section>

      <Link href="/member/privileges" className="mt-4 block rounded-2xl bg-emerald p-5 text-ivory">
        <p className="text-[10px] tracking-[0.3em] text-champagne">PRIVILEGES</p>
        <p className="mt-1 font-medium">แลกแต้มรับเมนูราคาพิเศษ เริ่มต้น 100 แต้ม →</p>
      </Link>

      <p className="mt-6 text-center text-[11px] text-muted">ทุกการใช้จ่าย 25 บาท สะสมได้ 1 คะแนน · เงื่อนไขเป็นไปตามที่บริษัทกำหนด</p>
    </main>
  );
}
