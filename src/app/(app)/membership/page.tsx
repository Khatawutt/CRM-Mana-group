import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { memberships, membershipTiers } from "@/db/schema";
import { requireUser } from "@/lib/session";
import { can } from "@/lib/permissions";
import { formatBaht, formatNumber } from "@/lib/format";
import { TierForm } from "./tier-form";

export default async function MembershipPage() {
  const user = await requireUser();
  const tiers = await db
    .select({
      tier: membershipTiers,
      members: sql<number>`count(${memberships.id})`,
    })
    .from(membershipTiers)
    .leftJoin(memberships, eq(memberships.tierId, membershipTiers.id))
    .groupBy(membershipTiers.id)
    .orderBy(membershipTiers.rank);
  const editable = can(user.role, "settings.manage");

  return (
    <div className="space-y-6">
      <header>
        <p className="text-xs tracking-[0.2em] text-champagne-700 uppercase">CRM-02 Membership</p>
        <h1 className="font-display text-3xl">MANA Membership</h1>
      </header>

      <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
        ค่าเกณฑ์ระดับและอัตราแต้มทั้งหมดเป็น <strong>ค่าทดลองสำหรับ Development</strong> ยังไม่อนุมัติ
        ต้องคำนวณ Food Cost, Gross Profit และต้นทุนสิทธิประโยชน์ก่อนกำหนดค่าจริง
        {editable ? " · BOM ปรับค่าได้ด้านล่าง ทุกการแก้ไขบันทึกใน Audit Log" : ""}
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {tiers.map(({ tier: t, members }) => (
          <article key={t.id} className={`card flex flex-col ${t.code === "SIGNATURE" ? "border-emerald bg-emerald text-ivory" : ""}`}>
            <p className={`text-[10px] tracking-[0.3em] ${t.code === "SIGNATURE" ? "text-champagne" : "text-champagne-700"}`}>MANA</p>
            <h2 className="font-display text-2xl">{t.name.replace("MANA ", "")}</h2>
            <p className="text-xs opacity-70">{t.subtitle}</p>
            <dl className="mt-4 space-y-1.5 text-sm">
              <div className="flex justify-between"><dt className="opacity-70">สมาชิก</dt><dd className="font-medium">{formatNumber(Number(members))}</dd></div>
              <div className="flex justify-between"><dt className="opacity-70">ยอด 12 เดือน</dt><dd>{t.minSpend12mSatang ? `≥ ${formatBaht(t.minSpend12mSatang)}` : "เริ่มต้น"}</dd></div>
              <div className="flex justify-between"><dt className="opacity-70">แต้ม / 100 บาท</dt><dd>{t.pointsPer100BahtX100 / 100}</dd></div>
              <div className="flex justify-between"><dt className="opacity-70">สถานะ</dt><dd>{t.approved ? "อนุมัติแล้ว" : "ค่าทดลอง"}</dd></div>
            </dl>
            <p className="mt-3 text-xs opacity-80">{t.benefits}</p>
            {editable && (
              <div className={t.code === "SIGNATURE" ? "text-charcoal" : ""}>
                <TierForm tier={t} />
              </div>
            )}
          </article>
        ))}
      </div>

      <section className="card text-sm">
        <h2 className="mb-2 font-semibold">กฎ Points Ledger</h2>
        <ul className="list-disc space-y-1 pl-5 text-muted">
          <li>แต้มเปลี่ยนได้ผ่านรายการใน Ledger เท่านั้น (ได้รับ / แลก / ปรับ / หมดอายุ / คืน) ยอดคงเหลือ = ผลรวมของรายการ</li>
          <li>การปรับแต้มต้องระบุเหตุผล ทำได้เฉพาะ BOM และบันทึก Audit Log ทุกครั้ง</li>
          <li>ระดับสมาชิกอัปเกรดอัตโนมัติเมื่อยอด 12 เดือนถึงเกณฑ์ การลดระดับจะทำเป็นรอบทบทวน (Phase 2)</li>
          <li>บิลเดียวกันในสาขาเดียวกันบันทึกซ้ำไม่ได้ (กันยอดและแต้มซ้ำ)</li>
        </ul>
      </section>
    </div>
  );
}
