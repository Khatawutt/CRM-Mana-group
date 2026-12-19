"use client";

import { useActionState } from "react";
import type { Role } from "@/db/schema";
import { ROLE_LABEL } from "@/lib/permissions";
import { createUserAction, updateUserAction } from "./actions";

type Branch = { id: number; name: string };

export function CreateUserForm({ branches, allowBom = false }: { branches: Branch[]; allowBom?: boolean }) {
  const [state, action, pending] = useActionState(createUserAction, null);
  return (
    <form action={action} className="grid gap-3 sm:grid-cols-6">
      <div className="sm:col-span-2">
        <label className="label" htmlFor="newUserName">ชื่อ-นามสกุล</label>
        <input id="newUserName" name="name" required placeholder="เช่น กิตติ ใจดี" className="input" />
      </div>
      <div className="sm:col-span-2">
        <label className="label" htmlFor="newUserEmail">อีเมลเข้าสู่ระบบ</label>
        <input id="newUserEmail" name="email" type="email" required placeholder="staff@managroup.th" className="input" />
      </div>
      <div className="sm:col-span-2">
        <label className="label" htmlFor="newUserPass">รหัสผ่าน (อย่างน้อย 8 ตัว)</label>
        <input id="newUserPass" name="password" type="password" required minLength={8} className="input" />
      </div>
      <div className="sm:col-span-2">
        <label className="label" htmlFor="newUserRole">บทบาท (Role)</label>
        <select id="newUserRole" name="role" defaultValue="staff" className="input">
          {(Object.keys(ROLE_LABEL) as Role[])
            .filter((r) => allowBom || r !== "bom")
            .map((r) => (
              <option key={r} value={r}>{ROLE_LABEL[r]}</option>
            ))}
        </select>
      </div>
      <div className="sm:col-span-2">
        <label className="label" htmlFor="newUserBranch">สาขา (สำหรับ Supervisor / Staff)</label>
        <select id="newUserBranch" name="branchId" defaultValue="" className="input">
          <option value="">ทุกสาขา (Owner / BOM)</option>
          {branches.map((b) => (
            <option key={b.id} value={b.id}>{b.name}</option>
          ))}
        </select>
      </div>
      <div className="flex items-end justify-end gap-3 sm:col-span-2">
        <button className="btn-primary w-full" disabled={pending}>{pending ? "กำลังสร้าง…" : "+ เพิ่มพนักงาน"}</button>
      </div>
      {state?.error && <p className="text-sm text-danger sm:col-span-6">{state.error}</p>}
      {state?.ok && <p className="text-sm text-success sm:col-span-6">✓ {state.ok}</p>}
    </form>
  );
}

export function EditUserForm({
  user,
  branches,
  isSelf,
}: {
  user: { id: number; name: string; role: Role; branchId: number | null; active: boolean };
  branches: Branch[];
  isSelf: boolean;
}) {
  const [state, action, pending] = useActionState(updateUserAction, null);
  return (
    <details className="mt-1">
      <summary className="cursor-pointer text-xs text-champagne-700 hover:underline">แก้ไข / รีเซ็ตรหัสผ่าน</summary>
      <form action={action} className="mt-2 grid gap-2 rounded-lg border border-line bg-ivory/60 p-3 text-xs sm:grid-cols-6">
        <input type="hidden" name="id" value={user.id} />
        <div className="sm:col-span-2">
          <label className="label">ชื่อ</label>
          <input name="name" defaultValue={user.name} required className="input py-1.5 text-xs" />
        </div>
        <div>
          <label className="label">บทบาท</label>
          <select name="role" defaultValue={user.role} className="input py-1.5 text-xs">
            {(Object.keys(ROLE_LABEL) as Role[]).map((r) => (
              <option key={r} value={r}>{ROLE_LABEL[r]}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="label">สาขา</label>
          <select name="branchId" defaultValue={user.branchId ?? ""} className="input py-1.5 text-xs">
            <option value="">ทุกสาขา</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>{b.name.replace("MANA ", "")}</option>
            ))}
          </select>
        </div>
        <div className="sm:col-span-2">
          <label className="label">ตั้งรหัสผ่านใหม่ (เว้นว่างถ้าไม่เปลี่ยน)</label>
          <input name="newPassword" type="password" minLength={8} placeholder="••••••••" className="input py-1.5 text-xs" />
        </div>
        <div className="flex items-center gap-3 sm:col-span-4">
          <label className="inline-flex items-center gap-1.5">
            <input name="active" type="checkbox" defaultChecked={user.active} disabled={isSelf} />
            <span>เปิดใช้งานบัญชี {isSelf && "(บัญชีของคุณ)"}</span>
          </label>
          {isSelf && <input type="hidden" name="active" value="on" />}
          {state?.error && <span className="text-danger">{state.error}</span>}
          {state?.ok && <span className="text-success">✓ {state.ok}</span>}
        </div>
        <div className="flex justify-end sm:col-span-2">
          <button className="btn-primary px-3 py-1.5 text-xs" disabled={pending}>บันทึก</button>
        </div>
      </form>
    </details>
  );
}
