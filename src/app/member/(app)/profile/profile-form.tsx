"use client";

import { useActionState, useState } from "react";
import { memberProfileAction } from "../../actions";

type Me = {
  nickname: string | null;
  birthday: string | null;
  lineId: string | null;
  phone: string;
  email: string | null;
  favoriteMenu: string | null;
  dietaryInfo: string | null;
  preferredBranchId: number | null;
};

export function ProfileForm({ me, branches }: { me: Me; branches: { id: number; name: string }[] }) {
  const [state, action, pending] = useActionState(memberProfileAction, null);
  const [otpChallenge, setOtpChallenge] = useState("");
  const [otp, setOtp] = useState("");
  const [otpMessage, setOtpMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [linkReady, setLinkReady] = useState(false);

  async function requestLinkOtp() {
    setBusy(true); setOtpMessage("");
    try {
      const response = await fetch("/api/member/otp/request", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ phone: me.phone, purpose: "link_line" }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "ส่งรหัสยืนยันไม่สำเร็จ");
      setOtpChallenge(result.challengeId);
      if (result.developmentOtp) setOtp(result.developmentOtp);
    } catch (e) { setOtpMessage(e instanceof Error ? e.message : "ส่งรหัสยืนยันไม่สำเร็จ"); }
    finally { setBusy(false); }
  }

  async function verifyAndLink() {
    setBusy(true); setOtpMessage("");
    try {
      const response = await fetch("/api/member/otp/verify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ challengeId: otpChallenge, otp }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "รหัสยืนยันไม่ถูกต้อง");
      setLinkReady(true);
    } catch (e) { setOtpMessage(e instanceof Error ? e.message : "รหัสยืนยันไม่ถูกต้อง"); }
    finally { setBusy(false); }
  }
  return (
    <form action={action} className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="label" htmlFor="nickname">ชื่อเล่น</label>
          <input id="nickname" name="nickname" defaultValue={me.nickname ?? ""} className="input" />
        </div>
        <div>
          <label className="label" htmlFor="birthday">วันเกิด</label>
          {me.birthday ? (
            <>
              <input type="hidden" name="birthday" value={me.birthday} />
              <p className="input bg-ivory">{me.birthday.split("-").reverse().join("/")}</p>
            </>
          ) : (
            <input id="birthday" name="birthday" type="date" className="input" />
          )}
        </div>
      </div>
      <div>
        <p className="label">บัญชี LINE</p>
        <p className="mb-2 text-sm text-muted">{me.lineId ? "เชื่อมบัญชี LINE แล้ว" : "ยังไม่ได้เชื่อมบัญชี LINE"}</p>
        {!me.lineId && (!otpChallenge ? <button type="button" className="btn-ghost w-full" disabled={busy} onClick={requestLinkOtp}>ยืนยันเบอร์โทรเพื่อเชื่อม LINE</button> : <div className="space-y-2">
          <input aria-label="รหัส OTP" value={otp} onChange={(e) => setOtp(e.target.value)} inputMode="numeric" maxLength={6} placeholder="รหัส OTP 6 หลัก" className="input text-center font-mono tracking-[0.4em]" />
          {linkReady ? <a href="/api/member/line?intent=link" className="btn-ghost block w-full text-center">ดำเนินการเชื่อม LINE</a> : <button type="button" className="btn-ghost w-full" disabled={busy} onClick={verifyAndLink}>{busy ? "กำลังตรวจสอบ…" : "ยืนยันรหัส OTP"}</button>}
        </div>)}
        {otpMessage && <p role="alert" className="mt-2 text-sm text-danger">{otpMessage}</p>}
      </div>
      <div>
        <label className="label" htmlFor="email">อีเมล</label>
        <input id="email" name="email" type="email" defaultValue={me.email ?? ""} className="input" />
      </div>
      <div>
        <label className="label" htmlFor="preferredBranchId">สาขาที่ใช้บริการบ่อย</label>
        <select id="preferredBranchId" name="preferredBranchId" defaultValue={String(me.preferredBranchId ?? branches[0]?.id)} className="input">
          {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
      </div>
      <div>
        <label className="label" htmlFor="favoriteMenu">เมนูโปรด</label>
        <input id="favoriteMenu" name="favoriteMenu" defaultValue={me.favoriteMenu ?? ""} className="input" />
      </div>
      <div>
        <label className="label" htmlFor="dietaryInfo">แพ้อาหาร</label>
        <input id="dietaryInfo" name="dietaryInfo" defaultValue={me.dietaryInfo ?? ""} placeholder="เช่น แพ้กุ้ง" className="input" />
      </div>
      {state?.error && <p className="text-sm text-danger">{state.error}</p>}
      {state?.ok && <p className="text-sm text-success">✓ {state.ok}</p>}
      <button className="btn-primary w-full" disabled={pending}>{pending ? "กำลังบันทึก…" : "บันทึก"}</button>
    </form>
  );
}
