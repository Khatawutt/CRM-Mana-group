"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import type { FormState } from "./actions";

type Branch = { id: number; name: string };
type Initial = Partial<{
  id: number;
  firstName: string;
  lastName: string | null;
  nickname: string | null;
  phone: string;
  lineId: string | null;
  email: string | null;
  birthday: string | null;
  preferredBranchId: number | null;
  favoriteMenu: string | null;
  dietaryInfo: string | null;
  isCorporate: boolean;
  companyName: string | null;
  source: string | null;
}>;

export function CustomerForm({
  action,
  branches,
  initial,
  defaultBranchId,
  mode,
}: {
  action: (prev: FormState, fd: FormData) => Promise<FormState>;
  branches: Branch[];
  initial?: Initial;
  defaultBranchId?: number | null;
  mode: "create" | "edit";
}) {
  const [state, formAction, pending] = useActionState(action, null);
  const [corporate, setCorporate] = useState(initial?.isCorporate ?? false);
  const fe = state?.fieldErrors ?? {};
  const v = (k: keyof Initial) => state?.values?.[k] ?? String(initial?.[k] ?? "");

  const fp = (name: keyof Initial) => ({ name, defaultValue: v(name), error: fe[name] });

  return (
    <form key={JSON.stringify(state?.values ?? null)} action={formAction} className="space-y-6">
      {initial?.id && <input type="hidden" name="id" value={initial.id} />}

      <section className="card space-y-4">
        <h2 className="font-semibold">ข้อมูลลูกค้า</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field {...fp("firstName")} label="ชื่อ" required />
          <Field {...fp("lastName")} label="นามสกุล" />
          <Field {...fp("nickname")} label="ชื่อเล่น" />
          <Field {...fp("phone")} label="เบอร์โทรศัพท์" type="tel" required placeholder="08x-xxx-xxxx" />
          <Field {...fp("lineId")} label="LINE ID" />
          <Field {...fp("email")} label="อีเมล" type="email" />
          <Field {...fp("birthday")} label="วันเกิด" type="date" />
          <div>
            <label className="label" htmlFor="preferredBranchId">สาขาประจำ</label>
            <select id="preferredBranchId" name="preferredBranchId" className="input"
              defaultValue={String(initial?.preferredBranchId ?? defaultBranchId ?? branches[0]?.id ?? "")}>
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="source">ช่องทางที่รู้จัก</label>
            <select id="source" name="source" className="input" defaultValue={v("source") || "walk-in"}>
              {["walk-in", "QR", "LINE", "website", "referral", "Facebook", "Instagram", "Google"].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </div>
          <Field {...fp("favoriteMenu")} label="เมนูโปรด" />
        </div>
      </section>

      <section className="card space-y-4">
        <h2 className="font-semibold">ข้อมูลการแพ้อาหาร</h2>
        <p className="text-xs text-muted">ข้อมูลอ่อนไหว ใช้เพื่อความปลอดภัยในการบริการเท่านั้น ไม่ใช้เพื่อการตลาด</p>
        <Field {...fp("dietaryInfo")} label="แพ้อาหาร / ข้อจำกัด" placeholder="เช่น แพ้กุ้ง, ไม่ทานเนื้อวัว" />
      </section>

      <section className="card space-y-3">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="isCorporate" checked={corporate} onChange={(e) => setCorporate(e.target.checked)} />
          ลูกค้าองค์กร (ประชุม / จัดเลี้ยง / Lunch Box)
        </label>
        {corporate && <Field {...fp("companyName")} label="ชื่อบริษัท" />}
      </section>

      {mode === "create" && (
        <section className="card space-y-3">
          <h2 className="font-semibold">ความยินยอม (PDPA)</h2>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="privacyAck" required className="mt-1" />
            <span>แจ้ง Privacy Notice ให้ลูกค้ารับทราบแล้ว <span className="text-danger">*</span></span>
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="marketingConsent" className="mt-1" />
            <span>ลูกค้ายินยอมรับข่าวสารและโปรโมชั่น (ไม่บังคับ แยกจากการสมัครสมาชิก)</span>
          </label>
        </section>
      )}

      {state?.error && (
        <div className="rounded-lg border border-danger/30 bg-danger/5 px-4 py-3 text-sm text-danger">
          {state.error}
          {state.duplicateId && (
            <Link href={`/customers/${state.duplicateId}`} className="ml-2 font-medium underline">เปิดโปรไฟล์เดิม</Link>
          )}
        </div>
      )}

      <div className="flex gap-3">
        <button className="btn-primary" disabled={pending}>
          {pending ? "กำลังบันทึก…" : mode === "create" ? "สมัครสมาชิก" : "บันทึกการแก้ไข"}
        </button>
        <Link href={initial?.id ? `/customers/${initial.id}` : "/customers"} className="btn-ghost">ยกเลิก</Link>
      </div>
    </form>
  );
}

function Field({ name, label, type = "text", required = false, placeholder, defaultValue, error }: {
  name: string; label: string; type?: string; required?: boolean; placeholder?: string; defaultValue: string; error?: string;
}) {
  return (
    <div>
      <label className="label" htmlFor={name}>
        {label} {required && <span className="text-danger">*</span>}
      </label>
      <input id={name} name={name} type={type} required={required} defaultValue={defaultValue} placeholder={placeholder} className="input" />
      {error && <p className="mt-1 text-xs text-danger">{error}</p>}
    </div>
  );
}
