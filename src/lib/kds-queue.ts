import { createHash } from "node:crypto";
import { z } from "zod";
import { KDS_QUEUE_STATUSES, type KdsQueueStatus } from "../db/schema";

const itemSchema = z.object({
  name: z.string().trim().min(1).max(160),
  quantity: z.number().positive().max(1000).optional(),
  note: z.string().trim().max(300).optional(),
});

const common = {
  source: z.string().trim().min(1).max(80),
  idempotencyKey: z.string().trim().min(1).max(200),
  branchCode: z.string().trim().min(1).max(30).regex(/^[A-Z0-9_]+$/i).transform((v) => v.toUpperCase()),
  externalId: z.string().trim().max(120).optional(),
  displayName: z.string().trim().min(1).max(120),
  room: z.string().trim().max(40).optional(),
  partySize: z.number().int().min(1).max(500).optional(),
  pickupDate: z.iso.date().optional(),
  pickupSlot: z.string().trim().max(80).optional(),
  items: z.array(itemSchema).max(100).optional(),
  paymentStatus: z.enum(["unpaid", "pending", "paid", "refunded"]).optional(),
  requestedAt: z.iso.datetime({ offset: true }).optional(),
  note: z.string().trim().max(1000).optional(),
};

export const queueEventSchema = z.discriminatedUnion("eventType", [
  z.object({ ...common, eventType: z.literal("booking") }),
  z.object({ ...common, eventType: z.literal("hotel_order"), items: z.array(itemSchema).min(1).max(100) }),
  z.object({ ...common, eventType: z.literal("cookie_order"), items: z.array(itemSchema).min(1).max(100) }),
]);

export type QueueEventInput = z.infer<typeof queueEventSchema>;

export function isCookieOrderPaid(event: QueueEventInput): boolean {
  return event.eventType !== "cookie_order" || event.paymentStatus === "paid";
}

export function hasBookingPreorderItems(event: QueueEventInput): boolean {
  return event.eventType !== "booking" || Boolean(event.items?.length);
}

/** Explicit kitchen feed contract. Item notes are retained after removing common PII. */
export const KDS_DISPLAY_FIELDS = [
  "id", "eventType", "externalId", "branchCode", "displayName", "room", "partySize",
  "pickupDate", "pickupSlot", "items", "status", "requestedAt", "acknowledgedAt",
  "doneAt", "createdAt", "updatedAt",
] as const;

function redactKdsItemNote(value: string): string {
  return value
    .replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, "[redacted]")
    .replace(/(?<![A-Za-z0-9])\+?\d(?:[\s().-]*\d){8,}(?![A-Za-z0-9])/g, "[redacted]")
    .trim()
    .slice(0, 200);
}

export function projectKdsDisplayEvent(event: Record<string, unknown>, branchCode: string): Record<string, unknown> {
  const projected: Record<string, unknown> = {};
  for (const field of KDS_DISPLAY_FIELDS) {
    if (field === "branchCode") projected.branchCode = branchCode;
    else if (field === "items" && Array.isArray(event.items)) {
      projected.items = event.items.map((item) => {
        if (!item || typeof item !== "object" || Array.isArray(item)) return {};
        const record = item as Record<string, unknown>;
        return {
          ...(typeof record.name === "string" ? { name: record.name } : {}),
          ...(typeof record.quantity === "number" ? { quantity: record.quantity } : {}),
          ...(typeof record.note === "string" ? { note: redactKdsItemNote(record.note) } : {}),
        };
      });
    }
    else if (field in event) projected[field] = event[field];
  }
  return projected;
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export function canonicalPayloadHash(payload: unknown): string {
  return createHash("sha256").update(canonical(payload)).digest("hex");
}

export function compareIdempotencyHash(existingHash: string, incomingHash: string): "duplicate" | "conflict" {
  return existingHash === incomingHash ? "duplicate" : "conflict";
}

export const QUEUE_ACTIONS = ["acknowledge", "done", "prepare", "ready", "cancel"] as const;
export type QueueAction = (typeof QUEUE_ACTIONS)[number];

const nextStatus: Record<KdsQueueStatus, Partial<Record<QueueAction, KdsQueueStatus>>> = {
  new: { acknowledge: "acknowledged", prepare: "preparing", cancel: "cancelled" },
  acknowledged: { prepare: "preparing", done: "done", cancel: "cancelled" },
  preparing: { ready: "ready", done: "done", cancel: "cancelled" },
  ready: { done: "done", cancel: "cancelled" },
  done: {},
  cancelled: {},
};

export function transitionQueueStatus(status: KdsQueueStatus, action: QueueAction): KdsQueueStatus | null {
  return nextStatus[status]?.[action] ?? null;
}

export function isQueueStatus(value: string): value is KdsQueueStatus {
  return (KDS_QUEUE_STATUSES as readonly string[]).includes(value);
}
