// Role matrix from Spec v1.0 §7. Enforced on the server (pages + server actions),
// not only by hiding buttons.
import type { Role } from "@/db/schema";

export const PERMISSIONS = {
  "dashboard.all": ["owner", "bom"],
  "dashboard.own": ["owner", "bom", "supervisor"],
  "customer.create": ["bom", "supervisor", "staff"],
  "customer.search": ["owner", "bom", "supervisor", "staff"], // staff: limited view
  "customer.viewFull": ["owner", "bom", "supervisor"], // spending, full phone, notes
  "customer.edit": ["bom", "supervisor"],
  "visit.record": ["bom", "supervisor", "staff"],
  "points.redeem": ["bom", "supervisor", "staff"], // redeem a poster reward at the counter
  "points.reverseRedeem": ["bom", "supervisor"], // cancel a same-day redemption
  "points.requestAdjust": ["bom", "supervisor"], // supervisor submits request → BOM approves
  "points.adjust": ["bom"], // direct adjustment or approve pending requests
  "settings.manage": ["bom"],
  "tier.review": ["owner", "bom"], // view the review; applying needs settings.manage
  "users.manage": ["bom"], // sole super-admin account (brand.ops@manabkk.com)
  "campaigns.manage": ["owner", "bom"],
  "coupons.redeem": ["bom", "supervisor", "staff"],
  "reservations.view": ["owner", "bom", "supervisor", "staff"],
  "reservations.manage": ["bom", "supervisor", "staff"],
  "catering.manage": ["owner", "bom", "supervisor"],
  "feedback.manage": ["owner", "bom", "supervisor"],
  "automation.manage": ["bom"],
  "export.data": ["owner", "bom", "supervisor"],
  "audit.view": ["bom"], // logs, integrations, API contracts restricted to sole super-admin
  "kds.view": ["owner", "bom", "supervisor", "staff"],
  "kds.transition": ["bom", "supervisor", "staff"],
  "kds.reports": ["owner", "bom", "supervisor"],
  "kds.manage": ["bom", "supervisor"],
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export function can(role: Role, perm: Permission) {
  return (PERMISSIONS[perm] as readonly Role[]).includes(role);
}

export const ROLE_LABEL: Record<Role, string> = {
  owner: "Owner",
  bom: "Brand & Operation Manager",
  supervisor: "Supervisor",
  staff: "Staff",
};
