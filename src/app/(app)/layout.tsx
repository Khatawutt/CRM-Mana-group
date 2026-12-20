import { db } from "@/db";
import { branches } from "@/db/schema";
import { requireUser } from "@/lib/session";
import { can, ROLE_LABEL } from "@/lib/permissions";
import { isProductionMode } from "@/lib/app-mode";
import { logoutAction } from "@/app/login/actions";
import { AppShell } from "./app-shell";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const allBranches = await db.select().from(branches);
  const branchName = user.branchId ? (allBranches.find((b) => b.id === user.branchId)?.name ?? "Branch") : "All Branches";

  const nav = [
    can(user.role, "dashboard.own") && { href: "/dashboard", label: "Overview" },
    can(user.role, "kds.view") && { href: "/kds", label: "KDS Queue" },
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
    <AppShell
      nav={nav}
      userName={user.name}
      roleLabel={ROLE_LABEL[user.role]}
      branchName={branchName}
      isProductionMode={isProductionMode}
      logoutAction={logoutAction}
    >
      {children}
    </AppShell>
  );
}
