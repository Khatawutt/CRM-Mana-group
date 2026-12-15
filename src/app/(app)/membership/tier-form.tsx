"use client";

import { useActionState } from "react";
import { updateTierAction } from "./actions";

export function TierForm({ tier }: {
  tier: { id: number; minSpendSatang: number; satangPerPoint: number; benefits: string | null };
}) {
  const [msg, action, pending] = useActionState(updateTierAction, null);
  return (
    <form action={action} className="mt-4 space-y-3 border-t border-line pt-4">
      <input type="hidden" name="id" value={tier.id} />
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="label">ยอดภายใน 2 ปี (บาท)</label>
          <input name="minSpendBaht" type="number" min="0" step="1" defaultValue={tier.minSpendSatang / 100} className="input" />
        </div>
        <div>
          <label className="label">บาท ต่อ 1 แต้ม</label>
          <input name="bahtPerPoint" type="number" min="0" step="1" defaultValue={tier.satangPerPoint / 100} className="input" />
        </div>
      </div>
      <div>
        <label className="label">สิทธิประโยชน์</label>
        <textarea name="benefits" rows={2} defaultValue={tier.benefits ?? ""} className="input" />
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className={`text-xs ${msg?.startsWith("✓") ? "text-success" : "text-danger"}`}>{msg}</span>
        <button className="btn-ghost" disabled={pending}>บันทึก</button>
      </div>
    </form>
  );
}
