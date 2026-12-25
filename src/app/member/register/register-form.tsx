"use client";

import { useActionState, useState } from "react";
import { memberRegisterAction } from "../actions";

export function RegisterForm({ branches, defaultBranchId, phone }: {
  branches: { id: number; name: string }[];
  defaultBranchId?: number;
  phone: string;
}) {
  const [state, action, pending] = useActionState(memberRegisterAction, null);
  const [phoneValue, setPhoneValue] = useState(phone);
  const [challengeId, setChallengeId] = useState("");
  const [otp, setOtp] = useState("");
  const [verified, setVerified] = useState(Boolean(phone));
  const [otpError, setOtpError] = useState("");
  const [otpBusy, setOtpBusy] = useState(false);
  const v = (k: string, d = "") => state?.values?.[k] ?? d;

  async function requestCode() {
    setOtpBusy(true); setOtpError("");
    try {
      const response = await fetch("/api/member/otp/request", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ phone: phoneValue, purpose: "register" }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "ส่งรหัสยืนยันไม่สำเร็จ");
      setChallengeId(result.challengeId);
      if (result.developmentOtp) setOtp(result.developmentOtp);
    } catch (e) { setOtpError(e instanceof Error ? e.message : "ส่งรหัสยืนยันไม่สำเร็จ"); }
    finally { setOtpBusy(false); }
  }

  async function verifyCode() {
    setOtpBusy(true); setOtpError("");
    try {
      const response = await fetch("/api/member/otp/verify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ challengeId, otp }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "รหัสยืนยันไม่ถูกต้อง");
      setVerified(true);
    } catch (e) { setOtpError(e instanceof Error ? e.message : "รหัสยืนยันไม่ถูกต้อง"); }
    finally { setOtpBusy(false); }
  }

  return (
    <form key={JSON.stringify(state?.values ?? null)} action={action} className="space-y-4">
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
        <input id="phone" name="phone" type="tel" inputMode="tel" required value={phoneValue} onChange={(e) => { setPhoneValue(e.target.value); setVerified(false); setChallengeId(""); }} placeholder="08x-xxx-xxxx" className="input" readOnly={verified} />
      </div>
      {!verified && <div className="space-y-2">
        {!challengeId ? <button type="button" className="btn-primary w-full" disabled={otpBusy} onClick={requestCode}>{otpBusy ? "กำลังส่งรหัส…" : "ยืนยันเบอร์ด้วย OTP"}</button> : <>
          <input aria-label="รหัส OTP" value={otp} onChange={(e) => setOtp(e.target.value)} inputMode="numeric" maxLength={6} placeholder="รหัส OTP 6 หลัก" className="input text-center font-mono tracking-[0.4em]" />
          <button type="button" className="btn-primary w-full" disabled={otpBusy} onClick={verifyCode}>{otpBusy ? "กำลังตรวจสอบ…" : "ยืนยันรหัส OTP"}</button>
        </>}
        {otpError && <p role="alert" className="text-sm text-danger">{otpError}</p>}
      </div>}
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
      <button className="btn-primary w-full py-3" disabled={pending || !verified}>{pending ? "กำลังสมัคร…" : "สมัครสมาชิก"}</button>
    </form>
  );
}
