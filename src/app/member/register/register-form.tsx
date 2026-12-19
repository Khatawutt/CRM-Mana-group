"use client";

import { useActionState } from "react";
import { isProductionMode } from "@/lib/app-mode";
import { memberRegisterAction } from "../actions";

export function RegisterForm({ branches, defaultBranchId, phone, lineId = "" }: {
  branches: { id: number; name: string }[];
  defaultBranchId?: number;
  phone: string;
  lineId?: string;
}) {
  const [state, action, pending] = useActionState(memberRegisterAction, null);
  const v = (k: string, d = "") => state?.values?.[k] ?? d;
  return (
    <form key={JSON.stringify(state?.values ?? null)} action={action} className="space-y-4">
      {lineId && <input type="hidden" name="lineId" value={lineId} />}
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="label" htmlFor="firstName">ชื่อ *</label>
          <input id="firstName" name="firstName" required defaultValue={v("firstName")} className="input" />
        </div>
        <div>
          <label className="label" htmlFor="lastName">นามสกุล</label>
          <input id="lastName" name="lastName" defaultValue={v("lastName")} className="input" />
        </div>
        <div>
          <label className="label" htmlFor="nickname">ชื่อเล่น</label>
          <input id="nickname" name="nickname" defaultValue={v("nickname")} className="input" />
        </div>
        <div>
          <label className="label" htmlFor="birthday">วันเกิด</label>
          <input id="birthday" name="birthday" type="date" defaultValue={v("birthday")} className="input" />
        </div>
      </div>
      <div>
        <label className="label" htmlFor="phone">เบอร์โทรศัพท์ *</label>
        <input id="phone" name="phone" type="tel" inputMode="tel" required defaultValue={v("phone", phone)} placeholder="08x-xxx-xxxx" className="input" />
      </div>
      <div>
        <label className="label" htmlFor="preferredBranchId">สาขาที่ใช้บริการบ่อย</label>
        <select id="preferredBranchId" name="preferredBranchId" defaultValue={v("preferredBranchId", String(defaultBranchId ?? ""))} className="input">
          {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
      </div>
      <div>
        <label className="label" htmlFor="dietaryInfo">แพ้อาหาร (ถ้ามี)</label>
        <input id="dietaryInfo" name="dietaryInfo" defaultValue={v("dietaryInfo")} placeholder="เช่น แพ้กุ้ง แพ้ถั่ว" className="input" />
        <p className="mt-1 text-[11px] text-muted">ใช้เพื่อความปลอดภัยในการเตรียมอาหารเท่านั้น</p>
      </div>
      {!isProductionMode && (
        <div>
          <label className="label" htmlFor="otp">รหัส OTP</label>
          <input id="otp" name="otp" inputMode="numeric" maxLength={6} required className="input font-mono tracking-[0.4em]" />
          <p className="mt-1 text-[11px] text-champagne-700">โหมดทดลอง: ไม่ส่ง SMS จริง ใช้รหัส 123456</p>
        </div>
      )}

      <div className="space-y-3 rounded-xl border border-line bg-white p-4 text-sm">
        <label className="flex items-start gap-2">
          <input type="checkbox" name="privacyAck" required className="mt-1" />
          <span>ข้าพเจ้ารับทราบ <u>นโยบายความเป็นส่วนตัว</u> ของ MANA Group *</span>
        </label>
        <label className="flex items-start gap-2">
          <input type="checkbox" name="marketingConsent" className="mt-1" />
          <span>ยินดีรับข่าวสาร โปรโมชั่น และสิทธิพิเศษจาก MANA (เลือกหรือไม่ก็ได้ ยกเลิกได้ทุกเมื่อ)</span>
        </label>
      </div>

      {state?.error && <p className="text-sm text-danger">{state.error}</p>}
      <button className="btn-primary w-full py-3" disabled={pending}>{pending ? "กำลังสมัคร…" : "สมัครสมาชิก"}</button>
    </form>
  );
}
