import Link from "next/link";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { branches as branchTable, campaigns, coupons } from "@/db/schema";
import { requirePagePermission } from "@/lib/session";
import { can } from "@/lib/permissions";
import { getCustomer, listCustomers } from "@/lib/customers";
import { pointBalance, rewardOptions, todaysRedemptions } from "@/lib/redemption";
import { bangkokToday } from "@/lib/membership";
import { couponBlocker } from "@/lib/campaigns";
import { YEAR_END_CAMPAIGN, YEAR_END_REDEEM_FROM } from "@/lib/year-end-coupon";
import { formatDateTime, fullName, maskPhone } from "@/lib/format";
import { TierChip } from "@/components/chips";
import { PointsCampaignBanner } from "@/components/points-campaign-banner";
import { RedeemCouponForm, RedeemForm, ReverseForm } from "./forms";
import { QrCameraScanner } from "./qr-scanner";

// Counter flow: scan the member QR (a USB/Bluetooth scanner types the member code + Enter)
// or type 3+ characters of a name / phone → pick the member → redeem one poster reward.
export default async function RedeemPage({ searchParams }: PageProps<"/redeem">) {
  const user = await requirePagePermission("points.redeem");
  const sp = await searchParams;
  const q = (typeof sp.q === "string" ? sp.q : "").trim();
  let selectedId = Number(sp.c) || 0;

  const matches = !selectedId && q.length >= 3 ? await listCustomers({ q, limit: 10 }) : [];
  // A scanned QR is an exact member code: jump straight to that member.
  const exact = matches.find((m) => m.code.toUpperCase() === q.toUpperCase());
  if (exact) selectedId = exact.id;
  else if (matches.length === 1) selectedId = matches[0].id;

  const member = selectedId ? await getCustomer(selectedId) : null;
  const balance = member ? await pointBalance(member.customer.id) : 0;
  const options = member ? await rewardOptions(balance) : [];
  const todayStr = bangkokToday();
  const memberCoupons = member
    ? (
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
          .where(and(eq(coupons.customerId, member.customer.id), eq(coupons.status, "active")))
          .orderBy(desc(coupons.createdAt))
      ).map((c) => ({
        id: c.id,
        code: c.code,
        campaignName: c.campaignName,
        discountText: c.discountText,
        expiresAt: c.expiresAt,
        billEarned: c.campaignCode === YEAR_END_CAMPAIGN,
        blocker: couponBlocker(c, todayStr) ?? (c.campaignCode === YEAR_END_CAMPAIGN && todayStr < YEAR_END_REDEEM_FROM ? "ใช้ได้ตั้งแต่ 1 ม.ค. 2570" : null),
      }))
    : [];
  const branchList = await db.select({ id: branchTable.id, name: branchTable.name }).from(branchTable);
  const today = await todaysRedemptions(user.branchId);
  const canReverse = can(user.role, "points.reverseRedeem");
  const bName = (id: number | null) => branchList.find((b) => b.id === id)?.name.replace("MANA ", "") ?? "—";

  return (
    <div className="space-y-6">
      <header>
        <p className="text-xs tracking-[0.2em] text-champagne-700 uppercase">Counter · Phase 2</p>
        <h1 className="font-display text-3xl">แลกแต้ม</h1>
      </header>

      <PointsCampaignBanner variant="staff" />

      <form className="card flex flex-wrap gap-3" action="/redeem">
        <input
          name="q"
          defaultValue={member ? "" : q}
          placeholder="สแกน QR บัตรสมาชิก หรือพิมพ์รหัส / 4 ตัวท้ายเบอร์ / ชื่อ"
          className="input min-w-0 flex-1"
          autoFocus
          autoComplete="off"
        />
        <button className="btn-primary">ค้นหา</button>
        <QrCameraScanner />
      </form>

      {!member && q.length > 0 && q.length < 3 && <p className="card text-sm text-muted">พิมพ์อย่างน้อย 3 ตัวอักษร</p>}
      {!member && q.length >= 3 && matches.length === 0 && <p className="card text-sm text-muted">ไม่พบสมาชิก “{q}”</p>}
      {!member && matches.length > 1 && (
        <ul className="card divide-y divide-line p-0">
          {matches.map((m) => (
            <li key={m.id}>
              <Link href={`/redeem?c=${m.id}`} className="flex items-center justify-between px-5 py-3 hover:bg-ivory">
                <span>
                  <span className="font-mono text-xs text-champagne-700">{m.code}</span> {fullName(m)}
                  <span className="text-xs text-muted"> · {maskPhone(m.phone)}</span>
                </span>
                <span className="text-sm">{m.points.toLocaleString()} แต้ม</span>
              </Link>
            </li>
          ))}
        </ul>
      )}

      {member && (
        <div className="grid gap-6 lg:grid-cols-5">
          <section className="card space-y-2 lg:col-span-2">
            <p className="font-mono text-xs tracking-widest text-champagne-700">{member.customer.code}</p>
            <h2 className="font-display text-2xl">{fullName(member.customer)}</h2>
            <p className="text-sm text-muted">{maskPhone(member.customer.phone)}</p>
            <TierChip code={member.membership?.tier.code ?? null} name={member.membership?.tier.name ?? null} />
            <p className="pt-2 text-sm text-muted">แต้มคงเหลือ</p>
            <p className="font-display text-4xl">{balance.toLocaleString()}</p>
            {member.customer.dietaryInfo && (
              <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">⚠ แพ้อาหาร: {member.customer.dietaryInfo}</p>
            )}
            <div className="flex gap-2 pt-2">
              <Link href={`/customers/${member.customer.id}`} className="btn-ghost">ดูโปรไฟล์</Link>
              <Link href="/redeem" className="btn-ghost">ลูกค้าคนถัดไป</Link>
            </div>
          </section>
          <section className="space-y-6 lg:col-span-3">
            <div className="card">
              <h2 className="mb-1 font-semibold">เลือกเมนูที่แลก</h2>
              <p className="mb-3 text-xs text-muted">หักแต้มในระบบ แล้วเก็บเงินราคาสมาชิกที่ POS ตามปกติ</p>
              <RedeemForm customerId={member.customer.id} rewards={options} branches={branchList} lockedBranchId={user.branchId} />
            </div>
            {memberCoupons.length > 0 && (
              <div className="card">
                <h2 className="mb-1 font-semibold">คูปองแคมเปญของลูกค้า ({memberCoupons.length})</h2>
                <p className="mb-3 text-xs text-muted">กดใช้คูปองเมื่อลูกค้าขอรับสิทธิ์ที่หน้าร้าน</p>
                <RedeemCouponForm coupons={memberCoupons} branches={branchList} lockedBranchId={user.branchId} />
              </div>
            )}
          </section>
        </div>
      )}

      <section className="card overflow-x-auto p-0">
        <h2 className="px-5 pt-5 pb-2 font-semibold">รายการแลกวันนี้{user.branchId ? ` · ${bName(user.branchId)}` : " · ทุกสาขา"}</h2>
        <table className="w-full min-w-[640px]">
          <thead>
            <tr><th className="th">เวลา</th><th className="th">สมาชิก</th><th className="th">รายการ</th><th className="th">สาขา</th><th className="th text-right">แต้ม</th>{canReverse && <th className="th" />}</tr>
          </thead>
          <tbody>
            {today.map((r) => (
              <tr key={r.id} className={r.cancelled ? "opacity-50" : ""}>
                <td className="td text-xs">{formatDateTime(r.createdAt)}</td>
                <td className="td"><Link href={`/customers/${r.customerId}`} className="hover:underline">{r.code} {r.nickname ?? r.firstName}</Link></td>
                <td className="td text-xs">{r.reason}{r.cancelled && <strong className="text-danger"> · ยกเลิกแล้ว</strong>}</td>
                <td className="td">{bName(r.branchId)}</td>
                <td className="td text-right text-danger">{r.points}</td>
                {canReverse && <td className="td">{!r.cancelled && <ReverseForm ledgerId={r.id} />}</td>}
              </tr>
            ))}
            {today.length === 0 && <tr><td colSpan={6} className="td py-6 text-center text-muted">ยังไม่มีการแลกแต้มวันนี้</td></tr>}
          </tbody>
        </table>
      </section>
    </div>
  );
}
