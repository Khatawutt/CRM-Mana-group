import { db } from "@/db";
import { branches } from "@/db/schema";
import { requireUser } from "@/lib/session";
import { can, ROLE_LABEL } from "@/lib/permissions";
import { isProductionMode } from "@/lib/app-mode";
import { logoutAction } from "@/app/login/actions";
import { NavLinks } from "./nav-links";
import Image from "next/image";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const allBranches = await db.select().from(branches);
  const currentBranch = user.branchId ? allBranches.find((b) => b.id === user.branchId) : null;
  const branchName = currentBranch?.name ?? "All Branches";
  const branchLogo = currentBranch?.code === "GARDEN"
    ? "/mana-garden-logo.jpg"
    : currentBranch?.code === "RATCHAYOTHIN"
      ? "/mana-ratchayothin-logo.jpg"
      : null;

  const nav = [
    can(user.role, "dashboard.own") && { href: "/dashboard", label: "Overview" },
    { href: "/customers", label: "Customers" },
    can(user.role, "customer.create") && { href: "/customers/new", label: "สมัครสมาชิก" },
    can(user.role, "points.redeem") && { href: "/redeem", label: "แลกแต้ม" },
    { href: "/membership", label: "Membership" },
    can(user.role, "reservations.manage") && { href: "/reservations", label: "Reservations" },
    can(user.role, "catering.manage") && { href: "/catering", label: "Catering" },
    can(user.role, "campaigns.manage") && { href: "/campaigns", label: "Campaigns" },
    can(user.role, "feedback.manage") && { href: "/feedback", label: "Feedback" },
    can(user.role, "automation.manage") && { href: "/automation", label: "Automation" },
    can(user.role, "users.manage") && { href: "/users", label: "Users" },
    can(user.role, "audit.view") && { href: "/integrations", label: "Integrations" },
    can(user.role, "audit.view") && { href: "/audit", label: "Audit Log" },
  ].filter(Boolean) as { href: string; label: string }[];

  return (
    <div className="min-h-screen lg:flex">
      <aside className="bg-gradient-to-b from-emerald via-[#15392f] to-[#1c4639] text-ivory lg:fixed lg:inset-y-0 lg:w-60">
        <div className="flex items-center justify-between px-5 py-4 lg:block lg:py-7">
          <div>
            {branchLogo ? (
              <Image src={branchLogo} alt={`${branchName} logo`} width={100} height={100} className="h-12 w-auto object-contain object-left" priority />
            ) : (
              <p className="font-display text-2xl leading-none tracking-[0.3em]">MANA Group</p>
            )}
            <p className="mt-1 text-[9px] tracking-[0.3em] text-champagne">CUSTOMER RELATIONSHIP</p>
          </div>
          {!isProductionMode && <span className="chip bg-champagne text-emerald lg:mt-4">DEV · DEMO DATA</span>}
        </div>
        <NavLinks items={nav} />
        <div className="hidden border-t border-white/10 px-5 py-4 text-xs lg:absolute lg:inset-x-0 lg:bottom-0 lg:block">
          <p className="font-medium">{user.name}</p>
          <p className="text-champagne">
            {ROLE_LABEL[user.role]} · {branchName}
          </p>
          <form action={logoutAction} className="mt-3">
            <button className="text-ivory/70 underline-offset-2 hover:underline">ออกจากระบบ</button>
          </form>
        </div>
      </aside>
      <div className="flex-1 lg:ml-60">
        <div className="flex items-center justify-between border-b border-line bg-white/60 px-4 py-2 text-xs lg:hidden">
          <span>
            {user.name} · {ROLE_LABEL[user.role]} · {branchName}
          </span>
          <form action={logoutAction}>
            <button className="underline">ออกจากระบบ</button>
          </form>
        </div>
        <main className="mx-auto max-w-6xl px-4 py-6 lg:px-8 lg:py-8">{children}</main>
        <footer className="px-4 pb-6 text-center text-[11px] text-muted lg:px-8">
          {isProductionMode
            ? "MANA Group · Customer Intelligence & Privilege"
            : "Development build · ข้อมูลทั้งหมดเป็นข้อมูลจำลอง · ไม่เชื่อมระบบจริงและไม่ส่งข้อความถึงลูกค้า"}
        </footer>
      </div>
    </div>
  );
}
