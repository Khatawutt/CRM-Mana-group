"use client";

import { useActionState } from "react";
import { isProductionMode } from "@/lib/app-mode";
import { memberLoginAction } from "../actions";

export function MemberLoginForm() {
  const [state, action, pending] = useActionState(memberLoginAction, null);
  const otpStep = state?.step === "otp";
  return (
    <form action={action} className="space-y-4">
      {otpStep ? (
        <>
          <input type="hidden" name="phone" value={state?.phone} />
          <p className="text-sm">ส่งรหัส OTP ไปที่ <strong>{state?.phone}</strong></p>
          <div>
            <label className="label" htmlFor="otp">รหัส OTP 6 หลัก</label>
            <input id="otp" name="otp" inputMode="numeric" maxLength={6} required autoFocus
              className="input text-center font-mono text-xl tracking-[0.5em]" />
          </div>
          <p className="rounded-lg bg-champagne-100 px-3 py-2 text-xs text-champagne-700">
            โหมดทดลอง: ไม่มีการส่ง SMS จริง ใช้รหัส <strong className="font-mono">123456</strong>
          </p>
        </>
      ) : (
        <div>
          <label className="label" htmlFor="phone">เบอร์โทรศัพท์</label>
          <input id="phone" name="phone" type="tel" inputMode="tel" required autoComplete="tel"
            placeholder="08x-xxx-xxxx" className="input text-lg" />
        </div>
      )}
      {state?.error && <p className="text-sm text-danger">{state.error}</p>}
      <button className="btn-primary w-full py-3" disabled={pending}>
        {pending ? "กำลังดำเนินการ…" : otpStep ? "ยืนยัน" : isProductionMode ? "เข้าสู่ระบบ" : "ขอรหัส OTP"}
      </button>
    </form>
  );
}
