import { NextResponse } from "next/server";
import { z } from "zod";
import { verifyApiKey, verifyLineSignature } from "@/lib/api-auth";
import { logAudit } from "@/lib/audit";
import { logIntegrationEvent } from "@/lib/integration-events";

const lineWebhookSchema = z.object({
  destination: z.string().optional(),
  events: z
    .array(
      z.object({
        type: z.string(),
        webhookEventId: z.string().optional(),
        timestamp: z.number().optional(),
        source: z.object({ type: z.string().optional(), userId: z.string().optional() }).optional(),
        message: z.object({ type: z.string().optional(), text: z.string().optional() }).optional(),
      }),
    )
    .default([]),
});

export async function POST(request: Request) {
  const rawBody = await request.text();
  const lineSig = request.headers.get("x-line-signature");
  const hasLineSecret = Boolean(process.env.LINE_CHANNEL_SECRET);

  const authorized = hasLineSecret
    ? verifyLineSignature(rawBody, lineSig)
    : verifyApiKey(request.headers.get("x-api-key"));

  if (!authorized) {
    return NextResponse.json({ error: "Unauthorized webhook signature" }, { status: 401 });
  }

  let json: unknown;
  try {
    json = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = lineWebhookSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid LINE webhook payload" }, { status: 400 });
  }

  const events = parsed.data.events;
  for (const ev of events) {
    await logIntegrationEvent({
      source: "line",
      eventType: `line.${ev.type}`,
      externalId: ev.webhookEventId ?? null,
      status: "mock",
      summary: `LINE ${ev.type}${ev.source?.userId ? ` from ${ev.source.userId.slice(0, 10)}…` : ""} (Dev Mock: no outbound reply)`,
      payload: { type: ev.type, sourceType: ev.source?.type ?? null, hasMessage: Boolean(ev.message) },
    });
  }

  if (events.length > 0) {
    await logAudit({
      userId: null,
      action: "webhook.line.received",
      entity: "integration",
      details: { count: events.length, types: events.map((e) => e.type), mode: "dev-mock" },
    });
  }

  return NextResponse.json({ ok: true, received: events.length, mode: "dev-mock" });
}
