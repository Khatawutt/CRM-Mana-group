"use client";

import { useActionState } from "react";
import { createRewardAction, updateRewardAction } from "./actions";

export function RewardEditForm({
  reward,
}: {
  reward: {
    id: number;
    code: string;
    name: string;
    pointsCost: number;
    memberPriceSatang: number;
    normalPriceSatang: number | null;
    rank: number;
    validUntil: string | null;
    active: boolean;
  };
}) {
  const [msg, action, pending] = useActionState(updateRewardAction, null);
  return (
    <details className="mt-2">
      <summary className="cursor-pointer text-xs text-champagne-700 hover:underline">แก้ไข</summary>
      <form action={action} className="mt-2 grid gap-2 rounded-lg border border-line bg-ivory/60 p-3 text-xs sm:grid-cols-6">
        <input type="hidden" name="id" value={reward.id} />
        <div className="sm:col-span-2">
          <label className="label">ชื่อเมนู</label>
          <input name="name" defaultValue={reward.name} required className="input py-1.5 text-xs" />
        </div>
        <div>
          <label className="label">แต้ม</label>
          <input name="pointsCost" type="number" min="1" defaultValue={reward.pointsCost} required className="input py-1.5 text-xs" />
        </div>
        <div>
          <label className="label">ราคาสมาชิก</label>
          <input name="memberPriceBaht" type="number" min="0" step="1" defaultValue={reward.memberPriceSatang / 100} required className="input py-1.5 text-xs" />
        </div>
        <div>
          <label className="label">ราคาปกติ</label>
          <input name="normalPriceBaht" type="number" min="0" step="1" defaultValue={reward.normalPriceSatang ? reward.normalPriceSatang / 100 : ""} className="input py-1.5 text-xs" />
        </div>
        <div>
          <label className="label">หมดเขต</label>
          <input name="validUntil" type="date" defaultValue={reward.validUntil ?? ""} className="input py-1.5 text-xs" />
        </div>
        <div className="flex items-center gap-3 sm:col-span-4">
          <label className="inline-flex items-center gap-1.5">
            <input name="active" type="checkbox" defaultChecked={reward.active} />
            <span>เปิดให้แลก</span>
          </label>
          <label className="inline-flex items-center gap-1.5">
            <span>ลำดับ</span>
            <input name="rank" type="number" min="0" defaultValue={reward.rank} className="input w-16 py-1 text-xs" />
          </label>
          {msg && <span className={msg.startsWith("✓") ? "text-success" : "text-danger"}>{msg}</span>}
        </div>
        <div className="flex justify-end sm:col-span-2">
          <button className="btn-primary px-3 py-1.5 text-xs" disabled={pending}>บันทึกเมนู</button>
        </div>
      </form>
    </details>
  );
}

export function CreateRewardForm() {
  const [msg, action, pending] = useActionState(createRewardAction, null);
  return (
    <details className="border-t border-line px-5 py-4">
      <summary className="cursor-pointer text-sm font-medium text-emerald hover:underline">+ เพิ่มเมนูแลกแต้มใหม่ (BOM)</summary>
      <form action={action} className="mt-3 grid gap-3 sm:grid-cols-6">
        <div>
          <label className="label">รหัส</label>
          <input name="code" required placeholder="R600" className="input" />
        </div>
        <div className="sm:col-span-2">
          <label className="label">ชื่อเมนู</label>
          <input name="name" required placeholder="เช่น Matcha Latte" className="input" />
        </div>
        <div>
          <label className="label">แต้มที่ใช้</label>
          <input name="pointsCost" type="number" min="1" required placeholder="150" className="input" />
        </div>
        <div>
          <label className="label">ราคาสมาชิก (฿)</label>
          <input name="memberPriceBaht" type="number" min="0" step="1" required placeholder="50" className="input" />
        </div>
        <div>
          <label className="label">ราคาปกติ (฿)</label>
          <input name="normalPriceBaht" type="number" min="0" step="1" placeholder="120" className="input" />
        </div>
        <div>
          <label className="label">ลำดับ</label>
          <input name="rank" type="number" min="0" defaultValue={10} className="input" />
        </div>
        <div className="sm:col-span-2">
          <label className="label">หมดเขต</label>
          <input name="validUntil" type="date" defaultValue="2027-12-31" className="input" />
        </div>
        <div className="flex items-end justify-end gap-3 sm:col-span-3">
          {msg && <span className={`text-xs ${msg.startsWith("✓") ? "text-success" : "text-danger"}`}>{msg}</span>}
          <button className="btn-primary" disabled={pending}>{pending ? "กำลังเพิ่ม…" : "เพิ่มเมนู"}</button>
        </div>
      </form>
    </details>
  );
}
