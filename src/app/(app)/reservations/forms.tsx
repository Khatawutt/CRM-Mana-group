"use client";

import { useActionState, useState } from "react";
import { DEPOSIT_STATUSES } from "@/db/schema";
import { COMMON_TIME_SLOTS, DEPOSIT_STATUS_LABEL, seatingZonesForBranch } from "@/lib/reservations";
import { createReservationAction } from "./actions";

export function CreateReservationForm({
  branches,
  lockedBranchId,
}: {
  branches: { id: number; code: string; name: string; lineConnected: boolean }[];
  lockedBranchId: number | null;
}) {
  const [state, action, pending] = useActionState(createReservationAction, null);
  const [selectedBranchId, setSelectedBranchId] = useState<number>(
    lockedBranchId ?? branches[0]?.id ?? 0,
  );
  const activeBranch = branches.find((b) => b.id === (lockedBranchId ?? selectedBranchId)) ?? branches[0];
  const branchZones = seatingZonesForBranch(activeBranch?.code);
  const lineConnected = Boolean(activeBranch?.lineConnected);
  // null = responsive default (open on md+ desktop/tablet, collapsed on < md phones)
  const [overrideOpen, setOverrideOpen] = useState<boolean | null>(null);
  const forceOpen = Boolean(state?.error) || Boolean(state?.duplicateDetected);
  const visibilityClass =
    forceOpen || overrideOpen === true
      ? "grid"
      : overrideOpen === false
        ? "hidden"
        : "hidden md:grid";

  return (
    <section className="card">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">สร้างการจองใหม่</h2>
        <button
          type="button"
          onClick={() => setOverrideOpen((v) => (v === null ? true : !v))}
          className="btn-ghost px-3 py-1.5 text-xs"
        >
          {forceOpen || overrideOpen === true
            ? "ซ่อนฟอร์ม"
            : overrideOpen === false
              ? "+ เปิดฟอร์มจองโต๊ะ"
              : "+ เปิด / ซ่อนฟอร์ม"}
        </button>
      </div>

      {state?.ok && overrideOpen === false && <p className="mt-2 text-sm text-success">✓ {state.ok}</p>}

      <form action={action} className={`${visibilityClass} mt-4 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6`}>
          <div>
            <label className="label" htmlFor="resBranch">สาขา</label>
            {lockedBranchId ? (
              <p className="input bg-ivory">{branches.find((b) => b.id === lockedBranchId)?.name.replace("MANA ", "")}</p>
            ) : (
              <select
                id="resBranch"
                name="branchId"
                value={selectedBranchId}
                onChange={(e) => setSelectedBranchId(Number(e.target.value))}
                className="input"
              >
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>{b.name.replace("MANA ", "")}</option>
                ))}
              </select>
            )}
          </div>
          <div className="lg:col-span-2">
            <label className="label" htmlFor="resName">ชื่อผู้จอง</label>
            <input id="resName" name="guestName" required placeholder="เช่น คุณสมชาย" autoComplete="name" className="input" />
          </div>
          <div>
            <label className="label" htmlFor="resPhone">เบอร์โทร (ผูกสมาชิก)</label>
            <input
              id="resPhone"
              name="phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              required
              placeholder="08x-xxx-xxxx"
              className="input"
            />
          </div>
          <div>
            <label className="label" htmlFor="resSize">จำนวนคน</label>
            <input
              id="resSize"
              name="partySize"
              type="number"
              inputMode="numeric"
              min="1"
              defaultValue={2}
              required
              className="input"
            />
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

          <div className="lg:col-span-2">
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
              {branchZones.map((zone) => (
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
            <input
              id="resDepositAmt"
              name="depositAmountBaht"
              type="number"
              inputMode="numeric"
              min="0"
              step="50"
              defaultValue={0}
              className="input"
            />
          </div>
          <div className="sm:col-span-2 lg:col-span-3">
            <label className="label" htmlFor="resNote">หมายเหตุ / โต๊ะพิเศษ / แพ้อาหาร</label>
            <input id="resNote" name="note" placeholder="เช่น ขอเก้าอี้เด็ก, โซนสวน, วันเกิด" className="input" />
          </div>
          <div className="flex items-end sm:col-span-2 lg:col-span-2">
            <button className="btn-primary w-full" disabled={pending}>{pending ? "กำลังบันทึก…" : "+ บันทึกการจอง"}</button>
          </div>

          <div className="flex flex-col gap-2 text-xs text-muted sm:col-span-2 sm:flex-row sm:flex-wrap sm:items-center sm:gap-4 lg:col-span-6">
            <label className={`inline-flex min-h-[36px] items-center gap-2 ${lineConnected ? "cursor-pointer" : "cursor-not-allowed opacity-60"}`}>
              <input
                key={activeBranch?.id ?? 0}
                type="checkbox"
                name="sendLineConfirm"
                defaultChecked={false}
                disabled={!lineConnected}
                className="h-4 w-4 rounded"
              />
              <span>
                {lineConnected
                  ? "ส่งข้อความยืนยันผ่าน LINE OA สาขานี้ (เฉพาะสมาชิกที่ผูก LINE แล้ว)"
                  : "LINE OA สาขานี้ยังไม่ได้เชื่อมต่อ (ปิดการส่งข้อความอัตโนมัติ)"}
              </span>
            </label>
            {state?.duplicateDetected && (
              <label className="inline-flex min-h-[36px] cursor-pointer items-center gap-2 font-medium text-amber-800">
                <input type="checkbox" name="allowDuplicate" className="h-4 w-4 rounded" />
                <span>ยืนยันบันทึกซ้ำแม้เบอร์โทรนี้มีจองในช่วงเวลาใกล้เคียงแล้ว</span>
              </label>
            )}
          </div>

          {state?.error && <p className="text-sm text-danger sm:col-span-2 lg:col-span-6">{state.error}</p>}
          {state?.ok && <p className="text-sm text-success sm:col-span-2 lg:col-span-6">✓ {state.ok}</p>}
      </form>
    </section>
  );
}
