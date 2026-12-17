"use client";

import { useActionState } from "react";
import { reviewPointRequestAction } from "./actions";

export function ReviewRequestForm({ requestId }: { requestId: number }) {
  const [state, action, pending] = useActionState(reviewPointRequestAction, null);
  if (state?.ok) return <p className="text-xs text-success">✓ {state.ok}</p>;
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="requestId" value={requestId} />
      <input
        name="reviewNote"
        placeholder="หมายเหตุ (บังคับหากปฏิเสธ)"
        className="input w-44 py-1 text-xs"
      />
      <button name="decision" value="approve" disabled={pending} className="btn-primary px-3 py-1 text-xs">
        อนุมัติ
      </button>
      <button name="decision" value="reject" disabled={pending} className="btn-ghost px-3 py-1 text-xs text-danger">
        ปฏิเสธ
      </button>
      {state?.error && <span className="w-full text-xs text-danger">{state.error}</span>}
    </form>
  );
}
