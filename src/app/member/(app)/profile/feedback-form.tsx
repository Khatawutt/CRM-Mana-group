"use client";

import { useActionState } from "react";
import type { FeedbackCategory } from "@/db/schema";
import { FEEDBACK_CATEGORY_LABEL } from "@/lib/spec-modules";
import { memberFeedbackAction } from "../../actions";

export function MemberFeedbackForm({
  branches,
  defaultBranchId,
}: {
  branches: { id: number; name: string }[];
  defaultBranchId: number | null;
}) {
  const [state, action, pending] = useActionState(memberFeedbackAction, null);
  return (
    <form action={action} className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="label" htmlFor="fbBranch">สาขาที่ใช้บริการ</label>
          <select id="fbBranch" name="branchId" defaultValue={defaultBranchId ?? branches[0]?.id} className="input">
            {branches.map((b) => (
              <option key={b.id} value={b.id}>{b.name.replace("MANA ", "")}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="fbRating">คะแนนความพึงพอใจ</label>
          <select id="fbRating" name="rating" defaultValue="5" className="input">
            <option value="5">★★★★★ (5 ดีมาก)</option>
            <option value="4">★★★★☆ (4 ดี)</option>
            <option value="3">★★★☆☆ (3 ปานกลาง)</option>
            <option value="2">★★☆☆☆ (2 ควรปรับปรุง)</option>
            <option value="1">★☆☆☆☆ (1 ต้องแก้ไขด่วน)</option>
          </select>
        </div>
      </div>
      <div>
        <label className="label" htmlFor="fbCat">หัวข้อ</label>
        <select id="fbCat" name="category" defaultValue="service" className="input">
          {(Object.keys(FEEDBACK_CATEGORY_LABEL) as FeedbackCategory[]).map((c) => (
            <option key={c} value={c}>{FEEDBACK_CATEGORY_LABEL[c]}</option>
          ))}
        </select>
      </div>
      <div>
        <label className="label" htmlFor="fbComment">ความคิดเห็น / ข้อเสนอแนะ</label>
        <textarea id="fbComment" name="comment" rows={2} placeholder="บอกเล่าประสบการณ์ที่ MANA..." className="input" />
      </div>
      {state?.error && <p className="text-xs text-danger">{state.error}</p>}
      {state?.ok && <p className="text-xs text-success">✓ {state.ok}</p>}
      <button className="btn-accent w-full" disabled={pending}>{pending ? "กำลังส่ง…" : "ส่งความคิดเห็น"}</button>
    </form>
  );
}
