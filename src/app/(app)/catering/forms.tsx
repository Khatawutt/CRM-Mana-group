"use client";

import { useActionState } from "react";
import type { EventType } from "@/db/schema";
import { EVENT_TYPE_LABEL } from "@/lib/spec-modules";
import { createCorporateAction, createEventLeadAction } from "./actions";

export function CreateEventLeadForm({
  branches,
  corporates,
  lockedBranchId,
}: {
  branches: { id: number; name: string }[];
  corporates: { id: number; companyName: string }[];
  lockedBranchId: number | null;
}) {
  const [state, action, pending] = useActionState(createEventLeadAction, null);
  return (
    <form action={action} className="grid gap-3 sm:grid-cols-6">
      <div className="sm:col-span-2">
        <label className="label" htmlFor="evTitle">ชื่องาน / รายละเอียด</label>
        <input id="evTitle" name="title" required placeholder="เช่น งานเลี้ยงปีใหม่ 80 ท่าน" className="input" />
      </div>
      <div>
        <label className="label" htmlFor="evType">ประเภทงาน</label>
        <select id="evType" name="eventType" defaultValue="catering" className="input">
          {(Object.keys(EVENT_TYPE_LABEL) as EventType[]).map((t) => (
            <option key={t} value={t}>{EVENT_TYPE_LABEL[t]}</option>
          ))}
        </select>
      </div>
      <div>
        <label className="label" htmlFor="evContact">ผู้ติดต่อ</label>
        <input id="evContact" name="contactName" required placeholder="คุณ..." className="input" />
      </div>
      <div>
        <label className="label" htmlFor="evPhone">เบอร์โทร</label>
        <input id="evPhone" name="phone" required placeholder="08x-xxx-xxxx" className="input" />
      </div>
      <div>
        <label className="label" htmlFor="evVal">มูลค่าประเมิน (บาท)</label>
        <input id="evVal" name="estimatedValueBaht" type="number" min="0" step="100" defaultValue={35000} className="input" />
      </div>
      <div className="sm:col-span-2">
        <label className="label" htmlFor="evCorp">ลูกค้าองค์กร (ถ้ามี)</label>
        <select id="evCorp" name="corporateAccountId" defaultValue="" className="input">
          <option value="">ไม่ระบุ / ลูกค้าบุคคล</option>
          {corporates.map((c) => (
            <option key={c.id} value={c.id}>{c.companyName}</option>
          ))}
        </select>
      </div>
      <div>
        <label className="label" htmlFor="evBranch">สาขา</label>
        {lockedBranchId ? (
          <p className="input bg-ivory">{branches.find((b) => b.id === lockedBranchId)?.name.replace("MANA ", "")}</p>
        ) : (
          <select id="evBranch" name="branchId" defaultValue="" className="input">
            <option value="">นอกสถานที่ / ทั้งสองสาขา</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>{b.name.replace("MANA ", "")}</option>
            ))}
          </select>
        )}
      </div>
      <div>
        <label className="label" htmlFor="evDate">วันที่จัดงาน</label>
        <input id="evDate" name="eventDate" type="date" className="input" />
      </div>
      <div>
        <label className="label" htmlFor="evGuests">จำนวนแขก</label>
        <input id="evGuests" name="guests" type="number" min="1" placeholder="50" className="input" />
      </div>
      <div className="flex items-end">
        <button className="btn-primary w-full" disabled={pending}>{pending ? "กำลังบันทึก…" : "+ เพิ่มลีดงาน"}</button>
      </div>
      {state?.error && <p className="text-sm text-danger sm:col-span-6">{state.error}</p>}
      {state?.ok && <p className="text-sm text-success sm:col-span-6">✓ {state.ok}</p>}
    </form>
  );
}

export function CreateCorporateForm() {
  const [state, action, pending] = useActionState(createCorporateAction, null);
  return (
    <details className="card">
      <summary className="cursor-pointer font-semibold text-emerald hover:underline">+ เพิ่มบัญชีลูกค้าองค์กร (Corporate Account)</summary>
      <form action={action} className="mt-3 grid gap-3 sm:grid-cols-6">
        <div className="sm:col-span-2">
          <label className="label">ชื่อบริษัท / องค์กร</label>
          <input name="companyName" required placeholder="บริษัท ... จำกัด" className="input" />
        </div>
        <div>
          <label className="label">ผู้ติดต่อหลัก</label>
          <input name="contactName" required className="input" />
        </div>
        <div>
          <label className="label">เบอร์โทร</label>
          <input name="phone" required className="input" />
        </div>
        <div>
          <label className="label">อีเมล</label>
          <input name="email" type="email" className="input" />
        </div>
        <div className="flex items-end">
          <button className="btn-ghost w-full" disabled={pending}>บันทึกองค์กร</button>
        </div>
        {state?.error && <p className="text-sm text-danger sm:col-span-6">{state.error}</p>}
        {state?.ok && <p className="text-sm text-success sm:col-span-6">✓ {state.ok}</p>}
      </form>
    </details>
  );
}
