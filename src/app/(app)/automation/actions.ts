"use server";

import { revalidatePath } from "next/cache";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { automationLogs, automationRules, customerConsents } from "@/db/schema";
import { requirePermission } from "@/lib/session";
import { logAudit } from "@/lib/audit";
import { listCustomers } from "@/lib/customers";

export async function toggleAutomationRuleAction(fd: FormData) {
  const user = await requirePermission("automation.manage");
  const id = Number(fd.get("id"));
  const enabled = fd.get("enabled") === "true";
  if (!id) return;

  const [updated] = await db
    .update(automationRules)
    .set({ enabled, updatedById: user.id, updatedAt: new Date() })
    .where(eq(automationRules.id, id))
    .returning();
  if (updated) {
    await logAudit({
      userId: user.id,
      action: "automation.toggle",
      entity: "automation_rule",
      entityId: updated.key,
      details: { enabled },
    });
  }
  revalidatePath("/automation");
}

/** Dry-run mock execution for one rule (never sends real LINE/SMS messages). */
export async function runMockAutomationAction(fd: FormData) {
  const user = await requirePermission("automation.manage");
  const key = String(fd.get("key") ?? "");
  if (!key) return;
  const [rule] = await db.select().from(automationRules).where(eq(automationRules.key, key));
  if (!rule) return;

  const consentRows = await db
    .select({ customerId: customerConsents.customerId, granted: customerConsents.granted })
    .from(customerConsents)
    .where(eq(customerConsents.type, "marketing"))
    .orderBy(desc(customerConsents.createdAt), desc(customerConsents.id));
  const marketingAllowed = new Map<number, boolean>();
  for (const r of consentRows) if (!marketingAllowed.has(r.customerId)) marketingAllowed.set(r.customerId, r.granted);

  const all = await listCustomers({ limit: 500 });
  let matched = all.filter((c) => marketingAllowed.get(c.id) === true);
  if (key === "inactive_30d" || key === "inactive_60d") matched = matched.filter((c) => c.segment === "at_risk" || c.segment === "lost");
  else if (key === "new_member") matched = matched.filter((c) => c.segment === "new" || c.segment === "no_visit");
  else if (key === "tier_upgrade") matched = matched.filter((c) => c.tierRank >= 2);

  const sample = matched.slice(0, 3);
  if (sample.length > 0) {
    await db.insert(automationLogs).values(
      sample.map((c) => ({
        ruleKey: rule.key,
        customerId: c.id,
        channel: "mock-line",
        messagePreview: `[MOCK · ไม่ส่งจริง] ถึง ${c.code} ${c.firstName}: ${rule.actionText}`,
        mode: "mock",
      })),
    );
  } else {
    await db.insert(automationLogs).values({
      ruleKey: rule.key,
      customerId: null,
      channel: "mock-line",
      messagePreview: `[MOCK · ทดสอบกฎ] ${rule.name}: ไม่พบลูกค้าที่เข้าเงื่อนไขและยินยอม PDPA ในรอบนี้`,
      mode: "mock",
    });
  }

  await logAudit({
    userId: user.id,
    action: "automation.mock_run",
    entity: "automation_rule",
    entityId: rule.key,
    details: { matchedTotal: matched.length, loggedSample: sample.length },
  });
  revalidatePath("/automation");
}
