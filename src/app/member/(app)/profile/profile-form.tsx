"use client";

import { useActionState } from "react";
import { memberProfileAction } from "../../actions";

type Me = {
  nickname: string | null;
  birthday: string | null;
  lineId: string | null;
  email: string | null;
  favoriteMenu: string | null;
  dietaryInfo: string | null;
  preferredBranchId: number | null;
};

export function ProfileForm({ me, branches }: { me: Me; branches: { id: number; name: string }[] }) {
  const [state, action, pending] = useActionState(memberProfileAction, null);
  return (
    <form action={action} className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="label" htmlFor="nickname">ชื่อเล่น</label>
          <input id="nickname" name="nickname" defaultValue={me.nickname ?? ""} className="input" />
        </div>
        <div>
          <label className="label" htmlFor="birthday">วันเกิด</label>
          {me.birthday ? (
            <>
              <input type="hidden" name="birthday" value={me.birthday} />
              <p className="input bg-ivory">{me.birthday.split("-").reverse().join("/")}</p>
            </>
          ) : (
            <input id="birthday" name="birthday" type="date" className="input" />
          )}
        </div>
      </div>
      <div>
        <label className="label" htmlFor="lineId">LINE ID</label>
        <input id="lineId" name="lineId" defaultValue={me.lineId ?? ""} className="input" />
      </div>
      <div>
        <label className="label" htmlFor="email">อีเมล</label>
        <input id="email" name="email" type="email" defaultValue={me.email ?? ""} className="input" />
      </div>
      <div>
        <label className="label" htmlFor="preferredBranchId">สาขาที่ใช้บริการบ่อย</label>
        <select id="preferredBranchId" name="preferredBranchId" defaultValue={String(me.preferredBranchId ?? branches[0]?.id)} className="input">
          {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
      </div>
      <div>
        <label className="label" htmlFor="favoriteMenu">เมนูโปรด</label>
        <input id="favoriteMenu" name="favoriteMenu" defaultValue={me.favoriteMenu ?? ""} className="input" />
      </div>
      <div>
        <label className="label" htmlFor="dietaryInfo">แพ้อาหาร</label>
        <input id="dietaryInfo" name="dietaryInfo" defaultValue={me.dietaryInfo ?? ""} placeholder="เช่น แพ้กุ้ง" className="input" />
      </div>
      {state?.error && <p className="text-sm text-danger">{state.error}</p>}
      {state?.ok && <p className="text-sm text-success">✓ {state.ok}</p>}
      <button className="btn-primary w-full" disabled={pending}>{pending ? "กำลังบันทึก…" : "บันทึก"}</button>
    </form>
  );
}
