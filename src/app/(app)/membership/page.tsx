import Link from "next/link";
import { asc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { memberships, membershipTiers, pointAdjustmentRequests, rewards } from "@/db/schema";
import { requireUser } from "@/lib/session";
import { can } from "@/lib/permissions";
import { formatBaht, formatDate, formatDateTime, formatNumber } from "@/lib/format";
import { daysUntilCampaignLaunch, POINTS_CAMPAIGN_START_THAI_FULL } from "@/lib/points-campaign";
import { getPointsCampaignStatus } from "@/lib/points-reset";
import { TierForm } from "./tier-form";
import { CreateRewardForm, RewardEditForm } from "./reward-form";
import { CampaignResetPanel } from "./campaign-reset-panel";

const CARD: Record<string, string> = {
  LAVENDER: "bg-white",
  OLIVE: "bg-champagne-100 border-champagne",
  SAGE: "bg-emerald text-ivory border-emerald",
};

export default async function MembershipPage() {
  const user = await requireUser();
  const campaignStatus = await getPointsCampaignStatus();
  const tiers = await db
    .select({ tier: membershipTiers, members: sql<number>`count(${memberships.id})` })
    .from(membershipTiers)
    .leftJoin(memberships, eq(memberships.tierId, membershipTiers.id))
    .groupBy(membershipTiers.id)
    .orderBy(membershipTiers.rank);
  const rewardList = await db.select().from(rewards).orderBy(asc(rewards.rank));
  const editable = can(user.role, "settings.manage");
  const canApprove = can(user.role, "points.adjust");
  const [{ pendingCount }] = canApprove
    ? await db
        .select({ pendingCount: sql<number>`count(*)::int` })
        .from(pointAdjustmentRequests)
        .where(eq(pointAdjustmentRequests.status, "pending"))
    : [{ pendingCount: 0 }];

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs tracking-[0.2em] text-champagne-700 uppercase">CRM-02 Membership</p>
          <h1 className="font-display text-3xl">MANA Membership</h1>
          <p className="text-sm text-muted">ตามโปสเตอร์ MANA Membership ปัจจุบัน · ทุกการใช้จ่าย 25 บาท สะสมได้ 1 คะแนน · ระดับคิดจากยอดใช้จ่ายภายใน 2 ปี</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canApprove && (
            <Link href="/membership/approvals" className="btn-ghost">
              คำขอปรับแต้ม
              {pendingCount > 0 && (
                <span className="chip bg-danger text-white">{pendingCount}</span>
              )}
            </Link>
          )}
          {can(user.role, "tier.review") && <Link href="/membership/review" className="btn-primary">ทบทวนระดับสมาชิก</Link>}
        </div>
      </header>

      <CampaignResetPanel
        isTesting={campaignStatus.isTesting}
        daysRemaining={daysUntilCampaignLaunch()}
        launchDateFull={POINTS_CAMPAIGN_START_THAI_FULL}
        launchResetCompleted={campaignStatus.launchResetCompleted}
        preview={campaignStatus.preview}
        history={campaignStatus.history.map((h) => ({
          campaignKey: h.campaignKey,
          triggerSource: h.triggerSource,
          resetMembersCount: h.resetMembersCount,
          totalPointsCleared: h.totalPointsCleared,
          rejectedRequestsCount: h.rejectedRequestsCount,
          triggeredByName: h.triggeredByName,
          executedAtLabel: formatDateTime(h.executedAt),
          note: h.note,
        }))}
        canManage={editable}
      />

      <div className="grid gap-4 md:grid-cols-3">
        {tiers.map(({ tier: t, members }) => (
          <article key={t.id} className={`card flex flex-col ${CARD[t.code] ?? ""}`}>
            <p className={`text-[10px] tracking-[0.3em] ${t.code === "SAGE" ? "text-champagne" : "text-champagne-700"}`}>MANA</p>
            <h2 className="font-display text-2xl tracking-wide">{t.name}</h2>
            <p className="text-xs opacity-75">{t.subtitle}</p>
            <dl className="mt-4 space-y-1.5 text-sm">
              <div className="flex justify-between"><dt className="opacity-70">สมาชิก</dt><dd className="font-medium">{formatNumber(Number(members))}</dd></div>
              <div className="flex justify-between"><dt className="opacity-70">ยอดภายใน 2 ปี</dt><dd>{t.minSpendSatang ? `≥ ${formatBaht(t.minSpendSatang)}` : "เริ่มต้น"}</dd></div>
              <div className="flex justify-between"><dt className="opacity-70">อัตราสะสม</dt><dd>{t.satangPerPoint ? `${t.satangPerPoint / 100} บาท = 1 แต้ม` : "ไม่สะสม"}</dd></div>
              <div className="flex justify-between"><dt className="opacity-70">สถานะ</dt><dd>{t.approved ? "ตามโปสเตอร์" : "แก้ไขแล้ว รออนุมัติ"}</dd></div>
            </dl>
            <p className="mt-3 text-xs opacity-80">{t.benefits}</p>
            {editable && (
              <div className={t.code === "SAGE" ? "text-charcoal" : ""}>
                <TierForm tier={t} />
              </div>
            )}
          </article>
        ))}
      </div>

      <section className="card overflow-x-auto p-0">
        <div className="flex flex-wrap items-baseline justify-between gap-2 px-5 pt-5 pb-2">
          <h2 className="font-semibold">เมนูแลกแต้ม (รับสิทธิแลกซื้อ)</h2>
          <p className="text-xs text-muted">
            หมดเขต {formatDate(rewardList.find((r) => r.active)?.validUntil ?? null)} · พนักงานตัดแต้มได้ที่หน้า <Link href="/redeem" className="underline">แลกแต้ม</Link>
          </p>
        </div>
        <table className="w-full min-w-[600px]">
          <thead>
            <tr>
              <th className="th">รหัส / แต้ม</th>
              <th className="th">เมนู</th>
              <th className="th text-right">ราคาแลกซื้อ</th>
              <th className="th text-right">ราคาปกติ</th>
              <th className="th">สถานะ</th>
            </tr>
          </thead>
          <tbody>
            {rewardList.map((r) => (
              <tr key={r.id} className={r.active ? "" : "opacity-55"}>
                <td className="td">
                  <p className="font-medium">{r.pointsCost} POINT</p>
                  <p className="font-mono text-[11px] text-muted">{r.code}</p>
                </td>
                <td className="td">
                  <p>{r.name}</p>
                  {r.validUntil && <p className="text-[11px] text-muted">ถึง {formatDate(r.validUntil)}</p>}
                  {editable && <RewardEditForm reward={r} />}
                </td>
                <td className="td text-right font-medium text-emerald">{formatBaht(r.memberPriceSatang)}</td>
                <td className="td text-right text-muted line-through">{r.normalPriceSatang ? formatBaht(r.normalPriceSatang) : "—"}</td>
                <td className="td">
                  <span className={`chip ${r.active ? "bg-success/10 text-success" : "bg-ivory text-muted"}`}>
                    {r.active ? "เปิดแลก" : "ปิดชั่วคราว"}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {editable && <CreateRewardForm />}
      </section>

      <section className="card text-sm">
        <h2 className="mb-2 font-semibold">กฎ Points Ledger</h2>
        <ul className="list-disc space-y-1 pl-5 text-muted">
          <li>แต้มเปลี่ยนได้ผ่านรายการใน Ledger เท่านั้น (ได้รับ / แลก / ปรับ / หมดอายุ / คืน) ยอดคงเหลือ = ผลรวมของรายการ</li>
          <li>ทุก 25 บาทของยอดสุทธิ ได้ 1 แต้ม (ปัดเศษลง) เช่น บิล 1,250 บาท = 50 แต้ม</li>
          <li>การปรับแต้มโดยตรงทำได้เฉพาะ BOM ส่วน Supervisor สามารถส่งคำขอให้ BOM อนุมัติได้ พร้อมบันทึก Audit Log ทุกครั้ง</li>
          <li>ระดับสมาชิกอัปเกรดอัตโนมัติเมื่อยอดภายใน 2 ปีถึงเกณฑ์ การลดระดับทำผ่านหน้า &ldquo;ทบทวนระดับสมาชิก&rdquo; และต้องให้ BOM อนุมัติ</li>
          <li>บิลเดียวกันในสาขาเดียวกันบันทึกซ้ำไม่ได้ (กันยอดและแต้มซ้ำ)</li>
          <li>แคมเปญจริง MANA CRM เริ่มวันที่ 1 ม.ค. 2570 เวลา 00:00 น. ระบบจะรีเซ็ตแต้มช่วงทดสอบเป็น 0 ทั้งหมดผ่านรายการปรับยอดใน Ledger อัตโนมัติ (คงบัญชีและระดับสมาชิกไว้)</li>
        </ul>
      </section>
    </div>
  );
}
