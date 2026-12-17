import Link from "next/link";
import { asc, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { branches, customers, FEEDBACK_STATUSES, feedback } from "@/db/schema";
import { requirePagePermission } from "@/lib/session";
import { formatDateTime, fullName } from "@/lib/format";
import { FEEDBACK_CATEGORY_LABEL, FEEDBACK_STATUS_LABEL } from "@/lib/spec-modules";
import { updateFeedbackAction } from "./actions";

const STATUS_CHIP: Record<string, string> = {
  open: "bg-danger/10 text-danger",
  in_progress: "bg-amber-100 text-amber-900",
  resolved: "bg-success/10 text-success",
};

export default async function FeedbackPage() {
  const user = await requirePagePermission("feedback.manage");
  const allBranches = await db.select({ id: branches.id, name: branches.name }).from(branches).orderBy(asc(branches.id));
  const bName = (id: number) => allBranches.find((b) => b.id === id)?.name.replace("MANA ", "") ?? "—";

  const rows = await db
    .select({
      fb: feedback,
      customer: {
        id: customers.id,
        code: customers.code,
        firstName: customers.firstName,
        lastName: customers.lastName,
        nickname: customers.nickname,
      },
    })
    .from(feedback)
    .leftJoin(customers, eq(customers.id, feedback.customerId))
    .where(user.branchId ? eq(feedback.branchId, user.branchId) : undefined)
    .orderBy(desc(feedback.createdAt))
    .limit(100);

  const avgRating = rows.length ? (rows.reduce((s, r) => s + r.fb.rating, 0) / rows.length).toFixed(1) : "—";
  const lowOpen = rows.filter((r) => r.fb.rating <= 3 && r.fb.status !== "resolved").length;

  return (
    <div className="space-y-6">
      <header>
        <p className="text-xs tracking-[0.2em] text-champagne-700 uppercase">CRM-08 Customer Feedback</p>
        <h1 className="font-display text-3xl">ความพึงพอใจ &amp; ข้อร้องเรียน</h1>
        <p className="text-sm text-muted">ติดตามคะแนนบริการจาก Member App · คะแนน ≤ 3 ดาวจะถูกไฮไลต์เพื่อให้ Operations และ BOM ติดตามแก้ไขทันที</p>
      </header>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
        <div className="card">
          <p className="label">Average Rating</p>
          <p className="font-display text-3xl text-emerald">{avgRating} / 5</p>
          <p className="mt-1 text-xs text-muted">จากทั้งหมด {rows.length} รายการ</p>
        </div>
        <div className="card">
          <p className="label">Low Rating รอติดตาม</p>
          <p className={`font-display text-3xl ${lowOpen > 0 ? "text-danger" : "text-success"}`}>{lowOpen}</p>
          <p className="mt-1 text-xs text-muted">คะแนน ≤ 3 ดาวที่ยังไม่ปิดเคส</p>
        </div>
        <div className="card col-span-2 sm:col-span-1">
          <p className="label">Resolved Rate</p>
          <p className="font-display text-3xl">
            {rows.length ? `${Math.round((rows.filter((r) => r.fb.status === "resolved").length / rows.length) * 100)}%` : "—"}
          </p>
          <p className="mt-1 text-xs text-muted">ปิดเคสติดตามเรียบร้อยแล้ว</p>
        </div>
      </div>

      <section className="space-y-3">
        {rows.map(({ fb, customer }) => {
          const isLow = fb.rating <= 3;
          return (
            <article key={fb.id} className={`card space-y-3 ${isLow && fb.status !== "resolved" ? "border-danger/40 bg-red-50/30" : ""}`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`font-semibold ${isLow ? "text-danger" : "text-champagne-700"}`}>
                      {"★".repeat(fb.rating)}{"☆".repeat(5 - fb.rating)} ({fb.rating}/5)
                    </span>
                    <span className="chip bg-ivory text-charcoal">{FEEDBACK_CATEGORY_LABEL[fb.category]}</span>
                    <span className="chip bg-emerald-50 text-emerald">{bName(fb.branchId)}</span>
                    <span className={`chip ${STATUS_CHIP[fb.status] ?? ""}`}>{FEEDBACK_STATUS_LABEL[fb.status]}</span>
                    {isLow && fb.status !== "resolved" && <span className="chip bg-danger text-white">แจ้ง BOM ติดตามด่วน</span>}
                  </div>
                  <p className="mt-1.5 text-sm">{fb.comment || "(ไม่ได้ระบุข้อความเพิ่มเติม)"}</p>
                  <p className="mt-1 text-xs text-muted">
                    {formatDateTime(fb.createdAt)} ·{" "}
                    {customer ? (
                      <Link href={`/customers/${customer.id}`} className="underline">
                        {customer.code} {fullName(customer)}
                      </Link>
                    ) : (
                      "ลูกค้าทั่วไป"
                    )}
                  </p>
                </div>
              </div>
              <form action={updateFeedbackAction} className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
                <input type="hidden" name="id" value={fb.id} />
                <input
                  name="resolutionNote"
                  defaultValue={fb.resolutionNote ?? ""}
                  placeholder="บันทึกการติดตามแก้ไข / ชดเชยลูกค้า"
                  className="input min-w-[220px] flex-1 py-1.5 text-xs"
                />
                <select name="status" defaultValue={fb.status} className="input w-auto py-1.5 text-xs">
                  {FEEDBACK_STATUSES.map((st) => (
                    <option key={st} value={st}>{FEEDBACK_STATUS_LABEL[st]}</option>
                  ))}
                </select>
                <button className="btn-primary px-3 py-1.5 text-xs">บันทึก</button>
              </form>
            </article>
          );
        })}
        {rows.length === 0 && <p className="card text-center text-sm text-muted">ยังไม่มีข้อมูลความพึงพอใจ</p>}
      </section>
    </div>
  );
}
