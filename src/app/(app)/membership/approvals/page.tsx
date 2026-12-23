import Link from "next/link";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { branches, customers, pointAdjustmentRequests, users } from "@/db/schema";
import { requirePagePermission } from "@/lib/session";
import { formatDateTime, fullName } from "@/lib/format";
import { ensureLaunchPointsReset } from "@/lib/points-reset";
import { PointsCampaignBanner } from "@/components/points-campaign-banner";
import { ReviewRequestForm } from "./review-form";

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  pending: { label: "รออนุมัติ", cls: "bg-amber-100 text-amber-900" },
  approved: { label: "อนุมัติแล้ว", cls: "bg-success/10 text-success" },
  rejected: { label: "ปฏิเสธ", cls: "bg-danger/10 text-danger" },
};

export default async function PointApprovalsPage() {
  await requirePagePermission("points.adjust");
  await ensureLaunchPointsReset();
  const allUsers = await db.select({ id: users.id, name: users.name }).from(users);
  const allBranches = await db.select({ id: branches.id, name: branches.name }).from(branches);
  const uName = (id: number | null) => allUsers.find((u) => u.id === id)?.name ?? "—";
  const bName = (id: number | null) => allBranches.find((b) => b.id === id)?.name.replace("MANA ", "") ?? "ทุกสาขา";

  const rows = await db
    .select({
      req: pointAdjustmentRequests,
      customer: {
        id: customers.id,
        code: customers.code,
        firstName: customers.firstName,
        lastName: customers.lastName,
        nickname: customers.nickname,
      },
    })
    .from(pointAdjustmentRequests)
    .innerJoin(customers, eq(customers.id, pointAdjustmentRequests.customerId))
    .orderBy(desc(pointAdjustmentRequests.createdAt))
    .limit(100);

  const pending = rows.filter((r) => r.req.status === "pending");
  const history = rows.filter((r) => r.req.status !== "pending");

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs tracking-[0.2em] text-champagne-700 uppercase">CRM-02 Governance</p>
          <h1 className="font-display text-3xl">คำขออนุมัติปรับแต้ม</h1>
          <p className="text-sm text-muted">คำขอปรับแต้มจาก Supervisor · ต้องให้ BOM ตรวจสอบและอนุมัติก่อนมีผลใน Points Ledger</p>
        </div>
        <Link href="/membership" className="btn-ghost">← กลับหน้า Membership</Link>
      </header>

      <PointsCampaignBanner variant="staff" />

      <section className="card overflow-x-auto p-0">
        <h2 className="px-5 pt-5 pb-2 font-semibold">รออนุมัติ ({pending.length})</h2>
        <table className="w-full min-w-[760px]">
          <thead>
            <tr>
              <th className="th">เวลา</th>
              <th className="th">สมาชิก</th>
              <th className="th">สาขา / ผู้ขอ</th>
              <th className="th text-right">แต้ม</th>
              <th className="th">เหตุผล</th>
              <th className="th">ดำเนินการ</th>
            </tr>
          </thead>
          <tbody>
            {pending.map(({ req, customer }) => (
              <tr key={req.id}>
                <td className="td text-xs">{formatDateTime(req.createdAt)}</td>
                <td className="td">
                  <Link href={`/customers/${customer.id}`} className="font-medium hover:underline">{fullName(customer)}</Link>
                  <p className="font-mono text-[11px] text-muted">{customer.code}</p>
                </td>
                <td className="td text-xs">
                  <p>{uName(req.requestedById)}</p>
                  <p className="text-muted">{bName(req.branchId)}</p>
                </td>
                <td className={`td text-right font-semibold ${req.points < 0 ? "text-danger" : "text-success"}`}>
                  {req.points > 0 ? "+" : ""}{req.points}
                </td>
                <td className="td text-xs">{req.reason}</td>
                <td className="td"><ReviewRequestForm requestId={req.id} /></td>
              </tr>
            ))}
            {pending.length === 0 && (
              <tr><td colSpan={6} className="td py-8 text-center text-muted">ไม่มีคำขอที่รออนุมัติ</td></tr>
            )}
          </tbody>
        </table>
      </section>

      <section className="card overflow-x-auto p-0">
        <h2 className="px-5 pt-5 pb-2 font-semibold">ประวัติการพิจารณา</h2>
        <table className="w-full min-w-[700px]">
          <thead>
            <tr>
              <th className="th">พิจารณาเมื่อ</th>
              <th className="th">สมาชิก</th>
              <th className="th text-right">แต้ม</th>
              <th className="th">เหตุผล / หมายเหตุ</th>
              <th className="th">ผู้พิจารณา</th>
              <th className="th">สถานะ</th>
            </tr>
          </thead>
          <tbody>
            {history.map(({ req, customer }) => {
              const badge = STATUS_BADGE[req.status];
              return (
                <tr key={req.id}>
                  <td className="td text-xs">{formatDateTime(req.reviewedAt ?? req.createdAt)}</td>
                  <td className="td">
                    <Link href={`/customers/${customer.id}`} className="hover:underline">{customer.code} {fullName(customer)}</Link>
                  </td>
                  <td className={`td text-right font-medium ${req.points < 0 ? "text-danger" : "text-success"}`}>
                    {req.points > 0 ? "+" : ""}{req.points}
                  </td>
                  <td className="td text-xs">
                    <p>{req.reason}</p>
                    {req.reviewNote && <p className="text-muted">หมายเหตุ: {req.reviewNote}</p>}
                  </td>
                  <td className="td text-xs">{uName(req.reviewedById)}</td>
                  <td className="td"><span className={`chip ${badge.cls}`}>{badge.label}</span></td>
                </tr>
              );
            })}
            {history.length === 0 && (
              <tr><td colSpan={6} className="td py-6 text-center text-muted">ยังไม่มีประวัติ</td></tr>
            )}
          </tbody>
        </table>
      </section>
    </div>
  );
}
