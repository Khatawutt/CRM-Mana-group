import { asc } from "drizzle-orm";
import { db } from "@/db";
import { branches, users } from "@/db/schema";
import { requirePagePermission } from "@/lib/session";
import { ROLE_LABEL } from "@/lib/permissions";
import { formatDate } from "@/lib/format";
import { CreateUserForm, EditUserForm } from "./user-forms";

export default async function UsersPage() {
  const me = await requirePagePermission("users.manage");
  const allBranches = await db.select({ id: branches.id, name: branches.name }).from(branches).orderBy(asc(branches.id));
  const allUsers = await db.select().from(users).orderBy(asc(users.id));
  const bName = (id: number | null) => allBranches.find((b) => b.id === id)?.name ?? "ทุกสาขา";

  return (
    <div className="space-y-6">
      <header>
        <p className="text-xs tracking-[0.2em] text-champagne-700 uppercase">CRM-11 Admin · RBAC</p>
        <h1 className="font-display text-3xl">จัดการผู้ใช้งาน</h1>
        <p className="text-sm text-muted">
          Brand &amp; Operation Manager เป็นบัญชีผู้ดูแลสูงสุด จัดการได้ทุกอย่าง (มีได้เพียง 1 บัญชี) · Owner ดูรายงานและภาพรวมได้ทุกสาขา · Supervisor / Staff ผูกตามสาขา
        </p>
      </header>

      <section className="card">
        <h2 className="mb-3 font-semibold">เพิ่มบัญชีพนักงานใหม่</h2>
        <CreateUserForm branches={allBranches} allowBom={!allUsers.some((u) => u.role === "bom")} />
      </section>

      <section className="card overflow-x-auto p-0">
        <h2 className="px-5 pt-5 pb-2 font-semibold">รายชื่อผู้ใช้งานทั้งหมด ({allUsers.length})</h2>
        <table className="w-full min-w-[680px]">
          <thead>
            <tr>
              <th className="th">ชื่อ / อีเมล</th>
              <th className="th">บทบาท</th>
              <th className="th">สาขา</th>
              <th className="th">สถานะ</th>
              <th className="th">สร้างเมื่อ</th>
            </tr>
          </thead>
          <tbody>
            {allUsers.map((u) => (
              <tr key={u.id} className={u.active ? "" : "opacity-55"}>
                <td className="td">
                  <p className="font-medium">{u.name} {u.id === me.id && <span className="text-xs text-champagne-700">(คุณ)</span>}</p>
                  <p className="font-mono text-xs text-muted">{u.email}</p>
                  <EditUserForm user={u} branches={allBranches} isSelf={u.id === me.id} />
                </td>
                <td className="td"><span className="chip bg-emerald-50 text-emerald">{ROLE_LABEL[u.role]}</span></td>
                <td className="td text-sm">{bName(u.branchId)}</td>
                <td className="td">
                  <span className={`chip ${u.active ? "bg-success/10 text-success" : "bg-ivory text-muted"}`}>
                    {u.active ? "ใช้งานอยู่" : "ปิดการใช้งาน"}
                  </span>
                </td>
                <td className="td text-xs text-muted">{formatDate(u.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
