"use client";

import { useActionState } from "react";
import { resetPointsCampaignAction } from "./actions";

export type CampaignResetHistoryItem = {
  campaignKey: string;
  triggerSource: string;
  resetMembersCount: number;
  totalPointsCleared: number;
  rejectedRequestsCount: number;
  triggeredByName: string | null;
  executedAtLabel: string;
  note: string | null;
};

const SOURCE_LABEL: Record<string, string> = {
  auto: "อัตโนมัติ (1/1/2570)",
  manual: "กดรีเซ็ตโดย BOM",
  api: "API / Scheduler",
  script: "CLI Script",
};

export function CampaignResetPanel({
  isTesting,
  daysRemaining,
  launchDateFull,
  launchResetCompleted,
  preview,
  history,
  canManage,
}: {
  isTesting: boolean;
  daysRemaining: number;
  launchDateFull: string;
  launchResetCompleted: boolean;
  preview: {
    membersWithNonZeroPoints: number;
    totalPositivePoints: number;
    pendingAdjustmentRequests: number;
  };
  history: CampaignResetHistoryItem[];
  canManage: boolean;
}) {
  const [state, action, pending] = useActionState(resetPointsCampaignAction, null);

  return (
    <section className="card space-y-4 border-champagne bg-champagne-100/35">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold tracking-[0.22em] text-champagne-700 uppercase">
            MANA CRM Points Campaign · Launch Control
          </p>
          <h2 className="font-display text-2xl">สถานะแคมเปญสะสมแต้ม &amp; รีเซ็ตแต้ม 1/1/2570</h2>
          <p className="mt-0.5 text-xs text-muted">
            {isTesting
              ? `ขณะนี้อยู่ในช่วงทดสอบ · ระบบจะรีเซ็ตแต้มสมาชิกทุกคนเป็น 0 โดยอัตโนมัติเวลา 00:00 น. วันที่ ${launchDateFull} (คงบัญชีและระดับสมาชิกไว้ พร้อมบันทึกประวัติใน Points Ledger)`
              : `เปิดแคมเปญสะสมแต้มจริง MANA CRM ตั้งแต่วันที่ ${launchDateFull} แล้ว`}
          </p>
        </div>
        <span
          className={`chip ${
            isTesting
              ? "bg-amber-100 text-amber-900"
              : launchResetCompleted
                ? "bg-success/15 text-success"
                : "bg-terracotta-100 text-terracotta-700"
          }`}
        >
          {isTesting
            ? `โหมดทดสอบ · เหลือ ${daysRemaining} วัน`
            : launchResetCompleted
              ? "เปิดแคมเปญจริงแล้ว · รีเซ็ตเรียบร้อย"
              : "รอรีเซ็ตเริ่มแคมเปญ"}
        </span>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-line bg-white px-4 py-3">
          <p className="label">สมาชิกที่มียอดแต้มคงเหลือ</p>
          <p className="font-display text-2xl">{preview.membersWithNonZeroPoints.toLocaleString()} ราย</p>
        </div>
        <div className="rounded-xl border border-line bg-white px-4 py-3">
          <p className="label">แต้มคงเหลือรวมในระบบ</p>
          <p className="font-display text-2xl">{preview.totalPositivePoints.toLocaleString()} แต้ม</p>
        </div>
        <div className="rounded-xl border border-line bg-white px-4 py-3">
          <p className="label">คำขอปรับแต้มรออนุมัติ</p>
          <p className="font-display text-2xl">{preview.pendingAdjustmentRequests.toLocaleString()} รายการ</p>
        </div>
      </div>

      {canManage && (isTesting || !launchResetCompleted) && (
        <details className="rounded-xl border border-line bg-white p-4">
          <summary className="cursor-pointer text-sm font-medium text-emerald hover:underline">
            รีเซ็ตแต้มเป็น 0 ทั้งหมดด้วยตนเอง (เฉพาะ BOM)
          </summary>
          <form action={action} className="mt-3 space-y-3">
            <p className="text-xs text-muted">
              {isTesting
                ? "การกดรีเซ็ตตอนนี้จะลงรายการปรับยอดให้แต้มคงเหลือของสมาชิกทุกคนเป็น 0 ทันที พร้อมยกเลิกคำขอปรับแต้มที่ค้างอนุมัติ (เก็บประวัติเดิมไว้ใน Points Ledger และระบบยังคงตั้งเวลารีเซ็ตอัตโนมัติในวันที่ 1/1/2570 เวลา 00:00 น. ไว้เหมือนเดิมหากมีการทดสอบเพิ่มเติม)"
                : "การกดรีเซ็ตจะลงรายการปรับยอดให้แต้มคงเหลือของสมาชิกทุกคนเป็น 0 พร้อมยกเลิกคำขอปรับแต้มที่ค้างอนุมัติ และบันทึก Audit Log ทุกครั้ง"}
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor="reset-confirm">
                  พิมพ์คำว่า RESET เพื่อยืนยัน *
                </label>
                <input
                  id="reset-confirm"
                  name="confirm"
                  required
                  placeholder="RESET"
                  autoComplete="off"
                  className="input font-mono uppercase"
                />
              </div>
              <div>
                <label className="label" htmlFor="reset-note">
                  หมายเหตุ (ไม่บังคับ)
                </label>
                <input
                  id="reset-note"
                  name="note"
                  maxLength={150}
                  placeholder="เช่น ล้างแต้มทดสอบก่อนเปิดแคมเปญ"
                  className="input"
                />
              </div>
            </div>
            {state?.error && <p className="text-xs text-danger">{state.error}</p>}
            {state?.ok && <p className="text-xs font-medium text-success">✓ {state.ok}</p>}
            <button type="submit" disabled={pending} className="btn-accent">
              {pending ? "กำลังรีเซ็ตแต้มทั้งหมด…" : "ยืนยันรีเซ็ตแต้มสมาชิกทุกคนเป็น 0"}
            </button>
          </form>
        </details>
      )}

      {history.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-line bg-white">
          <p className="px-4 pt-3 pb-1 text-xs font-semibold text-charcoal">ประวัติการรีเซ็ตแต้มแคมเปญ</p>
          <table className="w-full min-w-[560px]">
            <thead>
              <tr>
                <th className="th">เวลา</th>
                <th className="th">ช่องทาง</th>
                <th className="th">ผู้ดำเนินการ</th>
                <th className="th text-right">สมาชิก</th>
                <th className="th text-right">แต้มที่รีเซ็ต</th>
                <th className="th text-right">คำขอที่ยกเลิก</th>
              </tr>
            </thead>
            <tbody>
              {history.map((h) => (
                <tr key={h.campaignKey}>
                  <td className="td text-xs whitespace-nowrap">{h.executedAtLabel}</td>
                  <td className="td text-xs">
                    {SOURCE_LABEL[h.triggerSource] ?? h.triggerSource}
                    {h.note && <p className="text-[11px] text-muted">{h.note}</p>}
                  </td>
                  <td className="td text-xs">{h.triggeredByName ?? "ระบบอัตโนมัติ"}</td>
                  <td className="td text-right text-xs">{h.resetMembersCount.toLocaleString()}</td>
                  <td className="td text-right text-xs font-medium text-danger">
                    {h.totalPointsCleared > 0 ? `-${h.totalPointsCleared.toLocaleString()}` : "0"}
                  </td>
                  <td className="td text-right text-xs">{h.rejectedRequestsCount.toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
