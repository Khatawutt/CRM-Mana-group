import Link from "next/link";
import { asc, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { branches, customers, RESERVATION_STATUSES, reservations } from "@/db/schema";
import { requirePagePermission } from "@/lib/session";
import { can } from "@/lib/permissions";
import { displayPhone, formatDateTime, maskPhone } from "@/lib/format";
import { RESERVATION_STATUS_LABEL } from "@/lib/spec-modules";
import { CreateReservationForm } from "./forms";
import { updateReservationStatusAction } from "./actions";

const STATUS_STYLE: Record<string, string> = {
  pending: "bg-amber-100 text-amber-900",
  confirmed: "bg-emerald-50 text-emerald",
  seated: "bg-terracotta-100 text-terracotta-700",
  completed: "bg-success/10 text-success",
  cancelled: "bg-ivory text-muted",
  no_show: "bg-danger/10 text-danger",
};

export default async function ReservationsPage() {
  const user = await requirePagePermission("reservations.manage");
  const allBranches = await db.select({ id: branches.id, name: branches.name }).from(branches).orderBy(asc(branches.id));
  const bName = (id: number) => allBranches.find((b) => b.id === id)?.name.replace("MANA ", "") ?? "—";
  const full = can(user.role, "customer.viewFull");

  const rows = await db
    .select({
      res: reservations,
      memberCode: customers.code,
      dietaryInfo: customers.dietaryInfo,
    })
    .from(reservations)
    .leftJoin(customers, eq(customers.id, reservations.customerId))
    .where(user.branchId ? eq(reservations.branchId, user.branchId) : undefined)
    .orderBy(desc(reservations.reservedFor))
    .limit(100);

  return (
    <div className="space-y-6">
      <header>
        <p className="text-xs tracking-[0.2em] text-champagne-700 uppercase">CRM-05 Reservations</p>
        <h1 className="font-display text-3xl">ระบบจองโต๊ะ</h1>
        <p className="text-sm text-muted">
          บันทึกการจองโต๊ะและผูกข้อมูลสมาชิกอัตโนมัติจากเบอร์โทร · รองรับรับข้อมูลจากเว็บจองโต๊ะผ่าน `POST /api/v1/reservations`
        </p>
      </header>

      <section className="card">
        <h2 className="mb-3 font-semibold">สร้างการจองใหม่</h2>
        <CreateReservationForm branches={allBranches} lockedBranchId={user.branchId} />
      </section>

      <section className="card overflow-x-auto p-0">
        <h2 className="px-5 pt-5 pb-2 font-semibold">รายการจองล่าสุด ({rows.length})</h2>
        <table className="w-full min-w-[780px]">
          <thead>
            <tr>
              <th className="th">วันเวลาจอง</th>
              <th className="th">สาขา</th>
              <th className="th">ผู้จอง / สมาชิก</th>
              <th className="th text-right">คน</th>
              <th className="th">หมายเหตุ / แพ้อาหาร</th>
              <th className="th">สถานะ</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ res, memberCode, dietaryInfo }) => (
              <tr key={res.id}>
                <td className="td text-xs font-medium">{formatDateTime(res.reservedFor)}</td>
                <td className="td text-sm">{bName(res.branchId)}</td>
                <td className="td">
                  <p className="font-medium">
                    {res.customerId ? (
                      <Link href={`/customers/${res.customerId}`} className="hover:underline">
                        {res.guestName}
                      </Link>
                    ) : (
                      res.guestName
                    )}
                    {memberCode && <span className="ml-1.5 font-mono text-[11px] text-champagne-700">{memberCode}</span>}
                  </p>
                  <p className="font-mono text-xs text-muted">
                    {full ? displayPhone(res.phone) : maskPhone(res.phone)} · {res.source}
                  </p>
                </td>
                <td className="td text-right font-medium">{res.partySize}</td>
                <td className="td text-xs">
                  {res.note && <p>{res.note}</p>}
                  {dietaryInfo && <p className="mt-0.5 text-amber-800">⚠ แพ้อาหาร: {dietaryInfo}</p>}
                  {!res.note && !dietaryInfo && <span className="text-muted">—</span>}
                </td>
                <td className="td">
                  <form action={updateReservationStatusAction} className="flex items-center gap-1.5">
                    <input type="hidden" name="id" value={res.id} />
                    <span className={`chip ${STATUS_STYLE[res.status] ?? ""}`}>{RESERVATION_STATUS_LABEL[res.status]}</span>
                    <select name="status" defaultValue={res.status} className="input w-auto py-1 text-xs">
                      {RESERVATION_STATUSES.map((st) => (
                        <option key={st} value={st}>{RESERVATION_STATUS_LABEL[st]}</option>
                      ))}
                    </select>
                    <button className="btn-ghost px-2 py-1 text-xs">อัปเดต</button>
                  </form>
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr><td colSpan={6} className="td py-8 text-center text-muted">ยังไม่มีรายการจองโต๊ะ</td></tr>
            )}
          </tbody>
        </table>
      </section>
    </div>
  );
}
