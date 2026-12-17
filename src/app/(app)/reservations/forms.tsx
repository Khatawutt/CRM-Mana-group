"use client";

import { useActionState } from "react";
import { createReservationAction } from "./actions";

export function CreateReservationForm({
  branches,
  lockedBranchId,
}: {
  branches: { id: number; name: string }[];
  lockedBranchId: number | null;
}) {
  const [state, action, pending] = useActionState(createReservationAction, null);
  return (
    <form action={action} className="grid gap-3 sm:grid-cols-6">
      <div>
        <label className="label" htmlFor="resBranch">สาขา</label>
        {lockedBranchId ? (
          <p className="input bg-ivory">{branches.find((b) => b.id === lockedBranchId)?.name.replace("MANA ", "")}</p>
        ) : (
          <select id="resBranch" name="branchId" className="input">
            {branches.map((b) => (
              <option key={b.id} value={b.id}>{b.name.replace("MANA ", "")}</option>
            ))}
          </select>
        )}
      </div>
      <div className="sm:col-span-2">
        <label className="label" htmlFor="resName">ชื่อผู้จอง</label>
        <input id="resName" name="guestName" required placeholder="เช่น คุณสมชาย" className="input" />
      </div>
      <div>
        <label className="label" htmlFor="resPhone">เบอร์โทร (ผูกสมาชิกอัตโนมัติ)</label>
        <input id="resPhone" name="phone" required placeholder="08x-xxx-xxxx" className="input" />
      </div>
      <div>
        <label className="label" htmlFor="resSize">จำนวนคน</label>
        <input id="resSize" name="partySize" type="number" min="1" defaultValue={2} required className="input" />
      </div>
      <div>
        <label className="label" htmlFor="resSource">ช่องทาง</label>
        <select id="resSource" name="source" defaultValue="phone" className="input">
          <option value="phone">โทรศัพท์</option>
          <option value="line">LINE OA</option>
          <option value="web">Website</option>
          <option value="walk-in">Walk-in</option>
        </select>
      </div>
      <div className="sm:col-span-2">
        <label className="label" htmlFor="resTime">วันและเวลาจอง</label>
        <input id="resTime" name="reservedFor" type="datetime-local" required className="input" />
      </div>
      <div className="sm:col-span-3">
        <label className="label" htmlFor="resNote">หมายเหตุ / โต๊ะพิเศษ / แพ้อาหาร</label>
        <input id="resNote" name="note" placeholder="เช่น ขอเก้าอี้เด็ก, โซนสวน, วันเกิด" className="input" />
      </div>
      <div className="flex items-end">
        <button className="btn-primary w-full" disabled={pending}>{pending ? "กำลังบันทึก…" : "+ บันทึกการจอง"}</button>
      </div>
      {state?.error && <p className="text-sm text-danger sm:col-span-6">{state.error}</p>}
      {state?.ok && <p className="text-sm text-success sm:col-span-6">✓ {state.ok}</p>}
    </form>
  );
}
