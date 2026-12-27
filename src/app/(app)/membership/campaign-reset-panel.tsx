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
  preview,
  history,
}: {
  isTesting: boolean;
  daysRemaining: number;
  launchDateFull: string;
  preview: {
    membersWithNonZeroPoints: number;
    totalPositivePoints: number;
    pendingAdjustmentRequests: number;
  };
  history: CampaignResetHistoryItem[];
}) {
  return (
    <section className="card space-y-4 border-champagne bg-champagne-100/35">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold tracking-[0.22em] text-champagne-700 uppercase">
            MANA CRM Points Campaign · Balance Protection
          </p>
          <h2 className="font-display text-2xl">สถานะแคมเปญสะสมแต้ม · คงแต้มเดิม</h2>
          <p className="mt-0.5 text-xs text-muted">
            {isTesting
              ? `ก่อนเปิดแคมเปญอย่างเป็นทางการวันที่ ${launchDateFull} · แต้มเดิมคงอยู่ ไม่มีการล้างแต้มเมื่อถึงวันเปิดแคมเปญ`
              : `เปิดแคมเปญสะสมแต้มจริง MANA CRM ตั้งแต่วันที่ ${launchDateFull} · ใช้แต้มคงเหลือเดิมต่อได้`}
          </p>
        </div>
        <span className="chip bg-success/15 text-success">คงแต้มเดิม · ปิดการรีเซ็ต</span>
      </div>
      {isTesting && <p className="text-xs text-muted">เหลือ {daysRemaining} วันก่อนเปิดแคมเปญอย่างเป็นทางการ</p>}
      <p className="text-sm font-medium text-success">ไม่ล้างแต้มสมาชิกทั้งระบบ และไม่ยกเลิกคำขอปรับแต้มอัตโนมัติ</p>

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

      {history.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-line bg-white">
          <p className="px-4 pt-3 pb-1 text-xs font-semibold text-charcoal">ประวัติการรีเซ็ตแต้มแคมเปญ (รายการเดิม)</p>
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
