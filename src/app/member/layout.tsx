import type { Metadata, Viewport } from "next";
import { isProductionMode } from "@/lib/app-mode";
import { PointsCampaignBanner } from "@/components/points-campaign-banner";

export const metadata: Metadata = {
  title: isProductionMode ? "MANA Member" : "MANA Member · Development",
  description: "MANA Membership — บัตรสมาชิก แต้มสะสม และสิทธิพิเศษ",
  manifest: "/member.webmanifest",
  appleWebApp: { capable: true, title: "MANA Member", statusBarStyle: "black-translucent" },
};

export const viewport: Viewport = { themeColor: "#102D25", width: "device-width", initialScale: 1, viewportFit: "cover" };

export default function MemberRoot({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-[#e9e3d6]">
      <div className="relative mx-auto min-h-screen max-w-md bg-ivory shadow-sm">
        {!isProductionMode && (
          <div className="bg-champagne px-4 py-1 text-center text-[10px] tracking-wide text-emerald">
            DEVELOPMENT · ข้อมูลจำลอง · ยังไม่เปิดให้ลูกค้าใช้งานจริง
          </div>
        )}
        <PointsCampaignBanner variant="member-strip" />
        {children}
      </div>
    </div>
  );
}
