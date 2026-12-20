import { describe, expect, it } from "vitest";
import { canonicalPayloadHash, compareIdempotencyHash, hasBookingPreorderItems, isCookieOrderPaid, projectKdsDisplayEvent, queueEventSchema, transitionQueueStatus } from "./kds-queue";

describe("unified queue event validation", () => {
  it("accepts a booking without items and normalizes its branch", () => {
    const result = queueEventSchema.safeParse({
      eventType: "booking", source: "mana-booking", idempotencyKey: "booking-1",
      branchCode: "garden", displayName: "Table 4", partySize: 4,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.branchCode).toBe("GARDEN");
      expect(result.data.items).toBeUndefined();
    }
  });

  it("requires line items for hotel and cookie orders and validates quantity", () => {
    const common = { source: "test", idempotencyKey: "1", branchCode: "GARDEN", displayName: "Room 12" };
    expect(queueEventSchema.safeParse({ ...common, eventType: "hotel_order" }).success).toBe(false);
    expect(queueEventSchema.safeParse({ ...common, eventType: "cookie_order", items: [{ name: "Cookie", quantity: 0 }] }).success).toBe(false);
    expect(queueEventSchema.safeParse({ ...common, eventType: "cookie_order", items: [{ name: "Cookie", quantity: 2 }] }).success).toBe(true);
  });

  it("drops unrecognized top-level fields such as phone and payment-slip content", () => {
    const result = queueEventSchema.parse({
      eventType: "booking", source: "test", idempotencyKey: "1", branchCode: "GARDEN",
      displayName: "Table 4", phone: "0812345678", paymentSlip: "base64-private-content",
    });
    expect(result).not.toHaveProperty("phone");
    expect(result).not.toHaveProperty("paymentSlip");
  });

  it("validates branch syntax and skips bookings without preorder items", () => {
    const common = { source: "test", idempotencyKey: "1", branchCode: "GARDEN", displayName: "Table 4" };
    const booking = queueEventSchema.parse({ ...common, eventType: "booking" });
    expect(hasBookingPreorderItems(booking)).toBe(false);
    expect(hasBookingPreorderItems(queueEventSchema.parse({ ...booking, items: [{ name: "Cake" }] }))).toBe(true);
    expect(queueEventSchema.safeParse({ ...common, branchCode: "GARDEN-WEST", eventType: "booking" }).success).toBe(false);
  });

  it("requires paid cookie orders before queue insertion", () => {
    const common = { source: "test", idempotencyKey: "1", branchCode: "GARDEN", displayName: "Guest", items: [{ name: "Cookie" }] };
    expect(isCookieOrderPaid(queueEventSchema.parse({ ...common, eventType: "cookie_order", paymentStatus: "paid" }))).toBe(true);
    expect(isCookieOrderPaid(queueEventSchema.parse({ ...common, eventType: "cookie_order", paymentStatus: "pending" }))).toBe(false);
    expect(isCookieOrderPaid(queueEventSchema.parse({ ...common, eventType: "cookie_order" }))).toBe(false);
  });

  it("preserves allergy and preparation notes while redacting PII and omitting internal metadata", () => {
    const projected = projectKdsDisplayEvent({
      id: 12, eventType: "hotel_order", note: "guest@example.com", idempotencyKey: "secret", payloadHash: "hash",
      paymentStatus: "paid", branchId: 7, displayName: "Room Guest", items: [
        { name: "Tea", quantity: 1, note: "แพ้ถั่ว ไม่เผ็ด" },
        { name: "Coffee", note: "Call 081-234-5678 or guest@example.com" },
      ], status: "new",
    }, "GARDEN");
    expect(projected).toEqual({
      id: 12, eventType: "hotel_order", branchCode: "GARDEN", displayName: "Room Guest",
      items: [
        { name: "Tea", quantity: 1, note: "แพ้ถั่ว ไม่เผ็ด" },
        { name: "Coffee", note: "Call [redacted] or [redacted]" },
      ], status: "new",
    });
    expect(projected).not.toHaveProperty("note");
    expect(projected).not.toHaveProperty("idempotencyKey");
    expect(projected).not.toHaveProperty("payloadHash");
    expect(projected).not.toHaveProperty("paymentStatus");
  });
});

describe("queue idempotency", () => {
  it("hashes object keys canonically", () => {
    expect(canonicalPayloadHash({ a: 1, b: { x: true, y: [2, 3] } }))
      .toBe(canonicalPayloadHash({ b: { y: [2, 3], x: true }, a: 1 }));
  });

  it("treats matching hashes as duplicates and changed payloads as conflicts", () => {
    const first = canonicalPayloadHash({ eventType: "booking", partySize: 2 });
    const same = canonicalPayloadHash({ partySize: 2, eventType: "booking" });
    const changed = canonicalPayloadHash({ eventType: "booking", partySize: 3 });
    expect(compareIdempotencyHash(first, same)).toBe("duplicate");
    expect(compareIdempotencyHash(first, changed)).toBe("conflict");
  });
});

describe("queue transition guards", () => {
  it("allows normal progression and blocks invalid or terminal transitions", () => {
    expect(transitionQueueStatus("new", "acknowledge")).toBe("acknowledged");
    expect(transitionQueueStatus("new", "prepare")).toBe("preparing");
    expect(transitionQueueStatus("preparing", "ready")).toBe("ready");
    expect(transitionQueueStatus("preparing", "done")).toBe("done");
    expect(transitionQueueStatus("ready", "done")).toBe("done");
    expect(transitionQueueStatus("new", "ready")).toBeNull();
    expect(transitionQueueStatus("done", "cancel")).toBeNull();
    expect(transitionQueueStatus("cancelled", "acknowledge")).toBeNull();
  });
});
