"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function MemberLoginForm() {
  const router = useRouter();
  const [phone, setPhone] = useState("");
  const [challengeId, setChallengeId] = useState("");
  const [otp, setOtp] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function requestCode() {
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/member/otp/request", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ phone, purpose: "login" }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "ส่งรหัสยืนยันไม่สำเร็จ");
      setChallengeId(result.challengeId);
      if (result.developmentOtp) setOtp(result.developmentOtp);
    } catch (e) { setError(e instanceof Error ? e.message : "ส่งรหัสยืนยันไม่สำเร็จ"); }
    finally { setBusy(false); }
  }

  async function verifyCode() {
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/member/otp/verify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ challengeId, otp }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "รหัสยืนยันไม่ถูกต้อง");
      router.push(result.redirectUrl ?? "/member");
    } catch (e) { setError(e instanceof Error ? e.message : "รหัสยืนยันไม่ถูกต้อง"); }
    finally { setBusy(false); }
  }

  return (
    <div className="space-y-4">
      {!challengeId ? <>
        <div><label className="label" htmlFor="phone">เบอร์โทรศัพท์</label><input id="phone" value={phone} onChange={(e) => setPhone(e.target.value)} type="tel" inputMode="tel" autoComplete="tel" placeholder="08x-xxx-xxxx" className="input text-lg" /></div>
        <button type="button" className="btn-primary w-full py-3" disabled={busy} onClick={requestCode}>{busy ? "กำลังดำเนินการ…" : "ขอรหัส OTP"}</button>
      </> : <>
        <p className="text-sm">กรอกรหัส OTP ที่ส่งไปยังเบอร์โทรศัพท์ของคุณ</p>
        <div><label className="label" htmlFor="otp">รหัส OTP 6 หลัก</label><input id="otp" value={otp} onChange={(e) => setOtp(e.target.value)} inputMode="numeric" maxLength={6} className="input text-center font-mono text-xl tracking-[0.5em]" /></div>
        <button type="button" className="btn-primary w-full py-3" disabled={busy} onClick={verifyCode}>{busy ? "กำลังตรวจสอบ…" : "ยืนยัน"}</button>
      </>}
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    </div>
  );
}
