import { db } from "@/db";
import { branches } from "@/db/schema";
import { requireMember } from "@/lib/member-session";
import { currentConsents } from "@/lib/customers";
import { displayPhone, formatDate } from "@/lib/format";
import { memberConsentAction, memberLogoutAction } from "../../actions";
import { ProfileForm } from "./profile-form";
import { MemberFeedbackForm } from "./feedback-form";

export default async function MemberProfile() {
  const me = await requireMember();
  const consents = await currentConsents(me.id);
  const branchList = await db.select({ id: branches.id, name: branches.name }).from(branches);
  const marketingOn = consents.marketing?.granted ?? false;

  return (
    <main className="px-5 pt-6">
      <p className="text-[11px] tracking-[0.3em] text-champagne-700">PROFILE</p>
      <h1 className="font-display text-3xl">โปรไฟล์</h1>

      <section className="mt-4 rounded-2xl border border-line bg-white p-5">
        <p className="font-medium">{[me.firstName, me.lastName].filter(Boolean).join(" ")}</p>
        <p className="text-sm text-muted">{displayPhone(me.phone)} · {me.code}</p>
        <p className="mt-1 text-[11px] text-muted">เปลี่ยนชื่อหรือเบอร์โทร กรุณาติดต่อพนักงานที่ร้าน</p>
      </section>

      <section className="mt-4 rounded-2xl border border-line bg-white p-5">
        <h2 className="mb-3 font-semibold">ข้อมูลเพิ่มเติม</h2>
        <ProfileForm me={me} branches={branchList} />
      </section>

      <section className="mt-4 rounded-2xl border border-line bg-white p-5">
        <h2 className="font-semibold">ข่าวสารและโปรโมชั่น</h2>
        <p className="mt-1 text-sm text-muted">
          สถานะ: <strong className={marketingOn ? "text-success" : ""}>{marketingOn ? "รับข่าวสาร" : "ไม่รับข่าวสาร"}</strong>
          {consents.marketing && <span className="text-xs"> · อัปเดต {formatDate(consents.marketing.createdAt)}</span>}
        </p>
        <form action={memberConsentAction} className="mt-3">
          <input type="hidden" name="granted" value={String(!marketingOn)} />
          <button className="btn-ghost w-full">{marketingOn ? "ยกเลิกรับข่าวสาร" : "รับข่าวสารและสิทธิพิเศษ"}</button>
        </form>
        <p className="mt-2 text-[11px] text-muted">การยกเลิกรับข่าวสารไม่กระทบสถานะสมาชิกและแต้มสะสม</p>
      </section>

      <section className="mt-4 rounded-2xl border border-line bg-white p-5">
        <h2 className="mb-1 font-semibold">ให้คะแนนบริการ &amp; ข้อเสนอแนะ</h2>
        <p className="mb-3 text-xs text-muted">ความคิดเห็นของคุณช่วยให้ MANA ดูแลคุณได้ดียิ่งขึ้น</p>
        <MemberFeedbackForm branches={branchList} defaultBranchId={me.preferredBranchId} />
      </section>

      <form action={memberLogoutAction} className="mt-6">
        <button className="w-full py-3 text-sm text-muted underline">ออกจากระบบ</button>
      </form>
    </main>
  );
}
