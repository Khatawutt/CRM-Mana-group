import "server-only";
import { db } from "@/db";
import { auditLogs } from "@/db/schema";

export async function logAudit(entry: {
  userId: number | null;
  action: string;
  entity: string;
  entityId?: string | number | null;
  branchId?: number | null;
  details?: Record<string, unknown>;
}) {
  await db.insert(auditLogs).values({
    userId: entry.userId,
    action: entry.action,
    entity: entry.entity,
    entityId: entry.entityId == null ? null : String(entry.entityId),
    branchId: entry.branchId ?? null,
    details: entry.details ?? null,
  });
}
