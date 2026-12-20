"use client";

import { useActionState } from "react";
import { DEPOSIT_STATUSES } from "@/db/schema";
import { COMMON_TIME_SLOTS, DEPOSIT_STATUS_LABEL, SEATING_ZONES } from "@/lib/reservations";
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
          <option value="mana-booking">เว็บจองโต๊ะ</option>
          <option value="walk-in">Walk-in</option>
        </select>
      </div>

      <div className="sm:col-span-2">
        <label className="label" htmlFor="resTime">วันและเวลาจอง</label>
        <input id="resTime" name="reservedFor" type="datetime-local" required className="input" />
      </div>
      <div>
        <label className="label" htmlFor="resSlot">รอบเวลา</label>
        <select id="resSlot" name="timeSlot" defaultValue="" className="input">
          <option value="">ไม่ระบุรอบ</option>
          {COMMON_TIME_SLOTS.map((slot) => (
            <option key={slot} value={slot}>{slot}</option>
          ))}
        </select>
      </div>
      <div>
        <label className="label" htmlFor="resZone">โซนที่นั่ง</label>
        <select id="resZone" name="seatingZone" defaultValue="" className="input">
          <option value="">ไม่ระบุโซน</option>
          {SEATING_ZONES.map((zone) => (
            <option key={zone} value={zone}>{zone}</option>
          ))}
        </select>
      </div>
      <div>
        <label className="label" htmlFor="resTable">หมายเลขโต๊ะ</label>
        <input id="resTable" name="tableNo" placeholder="เช่น A1, P2" className="input" />
      </div>
      <div>
        <label className="label" htmlFor="resDeposit">สถานะมัดจำ</label>
        <select id="resDeposit" name="depositStatus" defaultValue="none" className="input">
          {DEPOSIT_STATUSES.map((ds) => (
            <option key={ds} value={ds}>{DEPOSIT_STATUS_LABEL[ds]}</option>
          ))}
        </select>
      </div>

      <div>
        <label className="label" htmlFor="resDepositAmt">ยอดมัดจำ (บาท)</label>
        <input id="resDepositAmt" name="depositAmountBaht" type="number" min="0" step="50" defaultValue={0} className="input" />
      </div>
      <div className="sm:col-span-3">
        <label className="label" htmlFor="resNote">หมายเหตุ / โต๊ะพิเศษ / แพ้อาหาร</label>
        <input id="resNote" name="note" placeholder="เช่น ขอเก้าอี้เด็ก, โซนสวน, วันเกิด" className="input" />
      </div>
      <div className="flex items-end sm:col-span-2">
        <button className="btn-primary w-full" disabled={pending}>{pending ? "กำลังบันทึก…" : "+ บันทึกการจอง"}</button>
      </div>

      <div className="flex flex-wrap items-center gap-4 text-xs text-muted sm:col-span-6">
        <label className="inline-flex items-center gap-1.5 cursor-pointer">
          <input type="checkbox" name="sendLineConfirm" defaultChecked className="rounded" />
          <span>ส่งข้อความยืนยันผ่าน LINE OA อัตโนมัติ (เฉพาะสมาชิกที่ผูก LINE แล้ว)</span>
        </label>
        {state?.duplicateDetected && (
          <label className="inline-flex items-center gap-1.5 cursor-pointer font-medium text-amber-800">
            <input type="checkbox" name="allowDuplicate" className="rounded" />
            <span>ยืนยันบันทึกซ้ำแม้เบอร์โทรนี้มีจองในช่วงเวลาใกล้เคียงแล้ว</span>
          </label>
        )}
      </div>

      {state?.error && <p className="text-sm text-danger sm:col-span-6">{state.error}</p>}
      {state?.ok && <p className="text-sm text-success sm:col-span-6">✓ {state.ok}</p>}
    </form>
  );
}
