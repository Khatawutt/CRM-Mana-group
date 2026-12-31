"use client";

import { useActionState } from "react";
import { redeemCouponAction, redeemRewardAction, reverseRedemptionAction, type RedeemState } from "./actions";

export type RewardOption = {
  id: number;
  code: string;
  name: string;
  pointsCost: number;
  memberPrice: string;
  normalPrice: string | null;
  blocker: string | null;
};

function Msg({ state }: { state: RedeemState }) {
  if (!state) return null;
  if (state.error) return <p className="rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">{state.error}</p>;
  if (state.ok) return <p className="rounded-lg bg-success/10 px-3 py-2 text-sm text-success">✓ {state.ok}</p>;
  return null;
}

/** One button per poster reward. The confirm step guards against a mis-tap at a busy counter. */
export function RedeemForm({
  customerId,
  rewards,
  branches,
  lockedBranchId,
}: {
  customerId: number;
  rewards: RewardOption[];
  branches: { id: number; name: string }[];
  lockedBranchId: number | null;
}) {
  const [state, action, pending] = useActionState(redeemRewardAction, null);
  return (
    <form
      action={action}
      className="space-y-3"
      onSubmit={(e) => {
        const btn = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
        if (btn && !window.confirm(`ยืนยันแลก ${btn.dataset.name} ใช้ ${btn.dataset.cost} แต้ม?`)) e.preventDefault();
      }}
    >
      <input type="hidden" name="customerId" value={customerId} />
      {lockedBranchId ? (
        <input type="hidden" name="branchId" value={lockedBranchId} />
      ) : (
        <div>
          <label className="label" htmlFor="redeemBranch">แลกที่สาขา</label>
          <select id="redeemBranch" name="branchId" className="input">
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </div>
      )}
      <Msg state={state} />
      <ul className="space-y-2">
        {rewards.map((r) => (
          <li key={r.id} className="flex items-center justify-between gap-3 rounded-lg border border-line bg-white px-3 py-2">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{r.name}</p>
              <p className="text-xs text-muted">
                {r.pointsCost} แต้ม · ราคาสมาชิก <strong className="text-charcoal">{r.memberPrice}</strong>
                {r.normalPrice && <span className="line-through"> {r.normalPrice}</span>}
              </p>
              {r.blocker && <p className="text-xs text-danger">{r.blocker}</p>}
            </div>
            <button
              name="rewardId"
              value={r.id}
              data-name={r.name}
              data-cost={r.pointsCost}
              disabled={pending || !!r.blocker}
              className="btn-primary shrink-0 px-3 py-1.5"
            >
              แลก
            </button>
          </li>
        ))}
      </ul>
    </form>
  );
}

export function ReverseForm({ ledgerId }: { ledgerId: number }) {
  const [state, action, pending] = useActionState(reverseRedemptionAction, null);
  if (state?.ok) return <p className="text-xs text-success">✓ {state.ok}</p>;
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="ledgerId" value={ledgerId} />
      <input name="reason" required minLength={5} placeholder="เหตุผลที่ยกเลิก" className="input w-40 py-1 text-xs" />
      <button className="btn-ghost px-2 py-1 text-xs" disabled={pending}>ยกเลิก</button>
      {state?.error && <span className="text-xs text-danger">{state.error}</span>}
    </form>
  );
}

export type CouponOption = {
  id: number;
  code: string;
  campaignName: string;
  discountText: string;
  expiresAt: string | null;
  billEarned?: boolean;
  blocker: string | null;
};

export function RedeemCouponForm({
  coupons,
  branches,
  lockedBranchId,
}: {
  coupons: CouponOption[];
  branches: { id: number; name: string }[];
  lockedBranchId: number | null;
}) {
  const [state, action, pending] = useActionState(redeemCouponAction, null);
  return (
    <form
      action={action}
      className="space-y-3"
      onSubmit={(e) => {
        const btn = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
        if (btn && !window.confirm(`ยืนยันใช้คูปอง ${btn.dataset.code} (${btn.dataset.discount})?`)) e.preventDefault();
      }}
    >
      {lockedBranchId ? (
        <input type="hidden" name="branchId" value={lockedBranchId} />
      ) : (
        <div>
          <label className="label" htmlFor="couponBranch">ใช้ที่สาขา</label>
          <select id="couponBranch" name="branchId" className="input">
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </div>
      )}
      {coupons.some((c) => c.billEarned && !c.blocker) && (
        <fieldset className="space-y-2 rounded-lg border border-champagne bg-ivory p-3">
          <legend className="px-1 text-sm font-semibold">SEE YOU IN 2027 · MANA Ratchayothin</legend>
          <label className="label" htmlFor="couponBillNo">เลขบิล POS ที่จะใช้ส่วนลด</label>
          <input id="couponBillNo" name="couponBillNo" maxLength={40} className="input" placeholder="เลขที่บิล" />
          <label className="label" htmlFor="couponAmount">ยอดก่อนหักคูปอง (บาท)</label>
          <input id="couponAmount" name="couponAmount" type="text" inputMode="decimal" className="input" />
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="couponConfirmed" className="mt-1"/> ยืนยันรับประทานที่ร้าน MANA Ratchayothin และไม่ใช้โปรอื่นร่วม</label>
          <p className="text-xs text-muted">ตรวจบิล POS ก่อนกดใช้ · เมื่อยืนยันแล้ว ลด 100 บาทใน POS โดยพนักงาน</p>
        </fieldset>
      )}
      <Msg state={state} />
      <ul className="space-y-2">
        {coupons.map((c) => (
          <li key={c.id} className="flex items-center justify-between gap-3 rounded-lg border border-champagne bg-champagne-100/50 px-3 py-2">
            <div className="min-w-0">
              <p className="font-mono text-xs text-champagne-700">{c.code}</p>
              <p className="truncate text-sm font-medium">{c.campaignName} · {c.discountText}</p>
              {c.blocker && <p className="text-xs text-danger">{c.blocker}</p>}
            </div>
            <button
              name="couponId"
              value={c.id}
              data-code={c.code}
              data-discount={c.discountText}
              disabled={pending || !!c.blocker}
              className="btn-primary shrink-0 px-3 py-1.5 text-xs"
            >
              ใช้คูปอง
            </button>
          </li>
        ))}
      </ul>
    </form>
  );
}
