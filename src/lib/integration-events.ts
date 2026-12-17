import "server-only";
import { db } from "@/db";
import { integrationEvents, type IntegrationSource, type IntegrationStatus } from "@/db/schema";

export async function logIntegrationEvent(entry: {
  source: IntegrationSource;
  eventType: string;
  externalId?: string | null;
  status: IntegrationStatus;
  summary?: string | null;
  payload?: Record<string, unknown> | null;
}) {
  await db.insert(integrationEvents).values({
    source: entry.source,
    eventType: entry.eventType,
    externalId: entry.externalId ?? null,
    status: entry.status,
    summary: entry.summary ?? null,
    payload: entry.payload ?? null,
  });
}
