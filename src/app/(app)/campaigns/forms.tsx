"use client";

import { useActionState } from "react";
import { SEGMENTS } from "@/lib/segments";
import { CAMPAIGN_TYPE_LABEL } from "@/lib/campaigns";
import type { CampaignType } from "@/db/schema";
import { createCampaignAction, issueCouponsAction } from "./actions";

export function CreateCampaignForm() {
  const [state, action, pending] = useActionState(createCampaignAction, null);
  return (
    <form action={action} className="grid gap-3 sm:grid-cols-6">
      <div>
        <label className="label" htmlFor="cCode">รหัสแคมเปญ</label>
        <input id="cCode" name="code" required placeholder="BDAY12" className="input" />
      </div>
      <div className="sm:col-span-2">
        <label className="label" htmlFor="cName">ชื่อแคมเปญ</label>
        <input id="cName" name="name" required placeholder="เช่น Welcome Back พิเศษ" className="input" />
      </div>
      <div>
        <label className="label" htmlFor="cType">ประเภท</label>
        <select id="cType" name="type" defaultValue="general" className="input">
          {(Object.keys(CAMPAIGN_TYPE_LABEL) as CampaignType[]).map((t) => (
            <option key={t} value={t}>{CAMPAIGN_TYPE_LABEL[t]}</option>
          ))}
        </select>
      </div>
      <div className="sm:col-span-2">
        <label className="label" htmlFor="cSeg">กลุ่มเป้าหมาย (Segment)</label>
        <select id="cSeg" name="targetSegment" defaultValue="" className="input">
          <option value="">ทุกกลุ่มลูกค้า (ที่ยินยอม PDPA)</option>
          {SEGMENTS.map((s) => (
            <option key={s.key} value={s.key}>{s.label} · {s.th}</option>
          ))}
        </select>
      </div>
      <div className="sm:col-span-3">
        <label className="label" htmlFor="cDiscount">สิทธิพิเศษ / ส่วนลด</label>
        <input id="cDiscount" name="discountText" required placeholder="เช่น ฟรีเครื่องดื่ม 1 แก้ว หรือ ส่วนลด 15%" className="input" />
      </div>
      <div>
        <label className="label" htmlFor="cStart">เริ่มวันที่</label>
        <input id="cStart" name="startsAt" type="date" className="input" />
      </div>
      <div>
        <label className="label" htmlFor="cEnd">หมดเขต</label>
        <input id="cEnd" name="endsAt" type="date" className="input" />
      </div>
      <div className="flex items-end">
        <button className="btn-primary w-full" disabled={pending}>{pending ? "กำลังสร้าง…" : "สร้างแคมเปญ"}</button>
      </div>
      <div className="sm:col-span-6">
        <label className="label" htmlFor="cDesc">รายละเอียดเพิ่มเติม (ถ้ามี)</label>
        <input id="cDesc" name="description" placeholder="เงื่อนไขการใช้สิทธิ์ที่หน้าร้าน" className="input" />
      </div>
      {state?.error && <p className="text-sm text-danger sm:col-span-6">{state.error}</p>}
      {state?.ok && <p className="text-sm text-success sm:col-span-6">✓ {state.ok}</p>}
    </form>
  );
}

export function IssueCouponsForm({ campaignId, disabled }: { campaignId: number; disabled: boolean }) {
  const [state, action, pending] = useActionState(issueCouponsAction, null);
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="campaignId" value={campaignId} />
      <button className="btn-primary px-3 py-1.5 text-xs" disabled={pending || disabled}>
        {pending ? "กำลังแจก…" : "แจกคูปองให้กลุ่มเป้าหมาย"}
      </button>
      {state?.error && <span className="text-xs text-danger">{state.error}</span>}
      {state?.ok && <span className="text-xs text-success">✓ {state.ok}</span>}
    </form>
  );
}
