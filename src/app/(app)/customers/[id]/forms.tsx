"use client";

import { useActionState } from "react";
import {
  addCustomerNoteAction,
  addCustomerTagAction,
  adjustPointsAction,
  recordVisitAction,
  requestAdjustPointsAction,
  type FormState,
} from "../actions";

function Msg({ state }: { state: FormState }) {
  if (!state) return null;
  if (state.error) return <p className="text-sm text-danger">{state.error}</p>;
  if (state.ok) return <p className="text-sm text-success">✓ {state.ok}</p>;
  return null;
}

export function RecordVisitForm({
  customerId,
  branches,
  lockedBranchId,
  yearEndEnabled = false,
}: {
  customerId: number;
  branches: { id: number; name: string }[];
  lockedBranchId: number | null;
  yearEndEnabled?: boolean;
}) {
  const [state, action, pending] = useActionState(recordVisitAction, null);
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="customerId" value={customerId} />
      <div className="grid grid-cols-2 gap-3">
        <div className="col-span-2">
          <label className="label" htmlFor="branchId">สาขา</label>
          {lockedBranchId ? (
            <p className="input bg-ivory">{branches.find((b) => b.id === lockedBranchId)?.name}</p>
          ) : (
            <select id="branchId" name="branchId" className="input">
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          )}
        </div>
        <div>
          <label className="label" htmlFor="billNo">เลขที่บิล</label>
          <input id="billNo" name="billNo" required className="input" placeholder="POS bill no." />
        </div>
        <div>
          <label className="label" htmlFor="amount">ยอดสุทธิ (บาท)</label>
          <input id="amount" name="amount" type="number" min="1" step="0.01" required className="input" />
        </div>
        <div>
          <label className="label" htmlFor="guests">จำนวนคน</label>
          <input id="guests" name="guests" type="number" min="1" className="input" />
        </div>
        <div>
          <label className="label" htmlFor="note">หมายเหตุ</label>
          <input id="note" name="note" className="input" />
        </div>
      </div>
      {yearEndEnabled && (
        <label className="flex items-start gap-2 rounded-lg border border-champagne bg-ivory p-3 text-sm">
          <input type="checkbox" name="yearEndDineIn" className="mt-1" />
          <span><strong>SEE YOU IN 2027</strong><br />ยืนยันบิล POS ชำระแล้ว และรับประทานที่ MANA Ratchayothin<br />ทุกยอด 2,026 บาท ระบบแจกคูปอง 100 บาท 1 ใบอัตโนมัติ</span>
        </label>
      )}
      <Msg state={state} />
      <button className="btn-primary w-full" disabled={pending}>{pending ? "กำลังบันทึก…" : "บันทึกการใช้บริการ"}</button>
    </form>
  );
}

export function AdjustPointsForm({ customerId }: { customerId: number }) {
  const [state, action, pending] = useActionState(adjustPointsAction, null);
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="customerId" value={customerId} />
      <div className="grid grid-cols-3 gap-3">
        <div>
          <label className="label" htmlFor="points">แต้ม (+/-)</label>
          <input id="points" name="points" type="number" required className="input" />
        </div>
        <div className="col-span-2">
          <label className="label" htmlFor="reason">เหตุผล (บังคับ)</label>
          <input id="reason" name="reason" required minLength={5} className="input" />
        </div>
      </div>
      <Msg state={state} />
      <button className="btn-ghost w-full" disabled={pending}>ปรับแต้ม (บันทึกใน Ledger + Audit)</button>
    </form>
  );
}

export function RequestAdjustPointsForm({ customerId }: { customerId: number }) {
  const [state, action, pending] = useActionState(requestAdjustPointsAction, null);
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="customerId" value={customerId} />
      <div className="grid grid-cols-3 gap-3">
        <div>
          <label className="label" htmlFor="reqPoints">แต้ม (+/-)</label>
          <input id="reqPoints" name="points" type="number" required className="input" />
        </div>
        <div className="col-span-2">
          <label className="label" htmlFor="reqReason">เหตุผล (บังคับ)</label>
          <input id="reqReason" name="reason" required minLength={5} className="input" />
        </div>
      </div>
      <Msg state={state} />
      <button className="btn-ghost w-full" disabled={pending}>ส่งคำขอปรับแต้มให้ BOM อนุมัติ</button>
    </form>
  );
}

export function AddTagForm({ customerId }: { customerId: number }) {
  const [state, action, pending] = useActionState(addCustomerTagAction, null);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="customerId" value={customerId} />
      <div className="flex gap-2">
        <input name="tag" required maxLength={40} placeholder="เพิ่มแท็ก เช่น VIP Family, ชอบไวน์" className="input flex-1 text-sm" />
        <button className="btn-ghost shrink-0" disabled={pending}>{pending ? "…" : "+ แท็ก"}</button>
      </div>
      <Msg state={state} />
    </form>
  );
}

export function AddNoteForm({ customerId }: { customerId: number }) {
  const [state, action, pending] = useActionState(addCustomerNoteAction, null);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="customerId" value={customerId} />
      <textarea
        name="note"
        required
        minLength={2}
        maxLength={500}
        rows={2}
        placeholder="บันทึกความชอบ โต๊ะประจำ หรือรายละเอียดการดูแลสำหรับทีม..."
        className="input text-sm"
      />
      <div className="flex items-center justify-between gap-2">
        <Msg state={state} />
        <button className="btn-ghost ml-auto shrink-0" disabled={pending}>{pending ? "กำลังบันทึก…" : "บันทึกหมายเหตุ"}</button>
      </div>
    </form>
  );
}
