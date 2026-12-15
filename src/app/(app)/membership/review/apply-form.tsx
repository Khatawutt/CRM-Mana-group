"use client";

import { useActionState, useState } from "react";
import { applyTierReviewAction, type ReviewState } from "./actions";

export type ChangeRow = {
  customerId: number; fromTierId: number; toTierId: number;
  code: string; name: string; from: string; to: string; spend: string; lastVisit: string; up: boolean;
};

export function ApplyForm({ rows, canApply, note }: { rows: ChangeRow[]; canApply: boolean; note?: string }) {
  const [state, action, pending] = useActionState<ReviewState, FormData>(applyTierReviewAction, null);
  // Rows change after an approval; anything not seen before starts unchecked so it gets a fresh look.
  const [pickedRaw, setPicked] = useState<Set<number>>(() => new Set(rows.map((r) => r.customerId)));
  const picked = new Set(rows.map((r) => r.customerId).filter((id) => pickedRaw.has(id)));
  const all = picked.size === rows.length && rows.length > 0;
  const toggle = (id: number) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <form
      action={action}
      onSubmit={(e) => {
        if (!confirm(`ยืนยันปรับระดับสมาชิก ${picked.size} คน?`)) e.preventDefault();
      }}
    >
      {state?.ok && <p className="mx-5 mb-3 rounded-lg bg-success/10 px-4 py-2 text-sm text-success">✓ {state.ok}</p>}
      {state?.error && <p className="mx-5 mb-3 rounded-lg bg-danger/10 px-4 py-2 text-sm text-danger">{state.error}</p>}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px]">
          <thead>
            <tr>
              <th className="th w-10">
                {canApply && (
                  <input type="checkbox" aria-label="เลือกทั้งหมด" checked={all}
                    onChange={() => setPicked(all ? new Set() : new Set(rows.map((r) => r.customerId)))} />
                )}
              </th>
              <th className="th">สมาชิก</th><th className="th">ระดับปัจจุบัน</th><th className="th">ระดับใหม่</th>
              <th className="th text-right">ยอดภายใน 2 ปี</th><th className="th">มาล่าสุด</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.customerId}>
                <td className="td">
                  {canApply && (
                    <input type="checkbox" name="change" value={`${r.customerId}:${r.fromTierId}:${r.toTierId}`}
                      checked={picked.has(r.customerId)} onChange={() => toggle(r.customerId)} aria-label={`เลือก ${r.code}`} />
                  )}
                </td>
                <td className="td"><a href={`/customers/${r.customerId}`} className="hover:underline"><span className="font-mono text-xs text-muted">{r.code}</span> {r.name}</a></td>
                <td className="td">{r.from}</td>
                <td className={`td font-medium ${r.up ? "text-success" : "text-danger"}`}>{r.up ? "▲" : "▼"} {r.to}</td>
                <td className="td text-right">{r.spend}</td>
                <td className="td text-xs">{r.lastVisit}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={6} className="td py-8 text-center text-muted">ไม่มีสมาชิกที่ต้องปรับระดับ</td></tr>}
          </tbody>
        </table>
      </div>
      {rows.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
          <p className="text-xs text-muted">{note ?? "ระบบจะตรวจยอดซ้ำอีกครั้งก่อนบันทึก รายการที่ข้อมูลเปลี่ยนไปแล้วจะถูกข้าม"}</p>
          {canApply && (
            <button className="btn-primary" disabled={pending || picked.size === 0}>
              {pending ? "กำลังบันทึก…" : `อนุมัติปรับระดับ ${picked.size} คน`}
            </button>
          )}
        </div>
      )}
    </form>
  );
}
