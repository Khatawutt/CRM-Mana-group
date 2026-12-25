import { getPointsCampaignNotice } from "@/lib/points-campaign";

export function PointsCampaignBanner({
  variant = "staff",
  className = "",
}: {
  variant?: "member-strip" | "member" | "staff";
  className?: string;
}) {
  const notice = getPointsCampaignNotice();
  if (!notice) return null;

  if (variant === "member-strip") {
    return (
      <div
        role="status"
        className={`border-b border-amber-300/80 bg-amber-50 px-4 py-1.5 text-center text-[11px] font-medium leading-snug text-amber-950 ${className}`}
      >
        {notice.stripText}
      </div>
    );
  }

  if (variant === "member") {
    return (
      <section
        role="status"
        className={`rounded-2xl border border-amber-300/90 bg-amber-50/90 px-4 py-3.5 text-amber-950 shadow-xs ${className}`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-semibold tracking-wide text-amber-900">
            ⚠ {notice.headline}
          </p>
          <span className="chip bg-amber-200/80 text-[10px] font-semibold text-amber-950">
            เริ่มจริง {notice.launchDateShort}
            {notice.daysRemaining > 0 ? ` · อีก ${notice.daysRemaining} วัน` : ""}
          </span>
        </div>
        <p className="mt-1.5 text-xs leading-relaxed text-amber-950/90">{notice.memberBody}</p>
      </section>
    );
  }

  return (
    <div
      role="status"
      className={`rounded-2xl border border-amber-300 bg-amber-50/90 px-4 py-3 text-sm text-amber-950 ${className}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-semibold text-amber-900">⚠ {notice.headline} (เริ่มแคมเปญจริง {notice.launchDateShort})</p>
        <span className="chip bg-amber-200/80 text-xs font-semibold text-amber-950">
          รีเซ็ตแต้มเป็น 0 อัตโนมัติ {notice.launchDateLabel}
          {notice.daysRemaining > 0 ? ` · อีก ${notice.daysRemaining} วัน` : ""}
        </span>
      </div>
      <p className="mt-1 text-xs leading-relaxed text-amber-950/85">{notice.staffBody}</p>
    </div>
  );
}
