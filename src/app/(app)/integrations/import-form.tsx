"use client";

import { useActionState } from "react";
import { importFoodStoryCsvAction } from "./actions";

export function FoodStoryImportForm({ branches }: { branches: { id: number; name: string }[] }) {
  const [state, action, pending] = useActionState(importFoodStoryCsvAction, null);
  return (
    <form action={action} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="fs-branch">สาขา *</label>
          <select id="fs-branch" name="branchId" required className="input">
            {branches.map((b) => (
              <option key={b.id} value={b.id}>{b.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="fs-file">ไฟล์ CSV จาก FoodStory POS *</label>
          <input id="fs-file" name="file" type="file" accept=".csv,text/csv" required className="input py-1.5 text-sm" />
        </div>
      </div>
      {state?.error && <p className="rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">{state.error}</p>}
      {state?.ok && <p className="rounded-lg bg-success/10 px-3 py-2 text-sm text-success">✓ {state.ok}</p>}
      <button className="btn-primary" disabled={pending}>
        {pending ? "กำลังนำเข้า…" : "นำเข้าบิล FoodStory & คำนวณแต้ม"}
      </button>
    </form>
  );
}
