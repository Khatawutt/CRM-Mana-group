import { describe, expect, it } from "vitest";
import { DEFAULT_HOTEL_INTAKE_REASONS, describeHotelIntakePause, parseHotelIntake } from "./hotel-intake";
import { normalizeLegacyOrders } from "./kds-legacy";

const closedAt = "2026-12-24T07:00:00.000Z"; // 14:00 Bangkok
const closed = parseHotelIntake({
  open: false,
  closedAt,
  graceEndsAt: "2026-12-24T07:10:00.000Z",
  reason: "ครัวแน่น / ออเดอร์ล้น",
  by: "ผจก.แนน",
  reasonOptions: ["ครัวแน่น / ออเดอร์ล้น", "อื่นๆ"],
})!;

describe("hotel intake switch", () => {
  it("returns null when Apps Script does not know the switch yet", () => {
    expect(parseHotelIntake(undefined)).toBeNull();
    expect(parseHotelIntake({})).toBeNull();
    expect(parseHotelIntake({ open: "false" })).toBeNull();
  });

  it("falls back to default reasonOptions when Apps Script returns an empty or missing list", () => {
    expect(parseHotelIntake({ open: true, reasonOptions: [] })?.reasonOptions).toEqual([...DEFAULT_HOTEL_INTAKE_REASONS]);
    expect(parseHotelIntake({ open: true, reasonOptions: ["  ", ""] })?.reasonOptions).toEqual([...DEFAULT_HOTEL_INTAKE_REASONS]);
    expect(parseHotelIntake({ open: true })?.reasonOptions).toEqual([...DEFAULT_HOTEL_INTAKE_REASONS]);
    expect(parseHotelIntake({ open: true, reasonOptions: [" ครัวแน่น ", "อื่นๆ"] })?.reasonOptions).toEqual([
      "ครัวแน่น",
      "อื่นๆ",
    ]);
  });

  it("describes a pause with who, why and the remaining grace", () => {
    const now = describeHotelIntakePause(closed, Date.parse(closedAt) + 5 * 60_000);
    expect(now.stale).toBe(false);
    expect(now.detail).toBe(
      "ปิดตั้งแต่ 14:00 น. (5 นาที) · เหตุผล: ครัวแน่น / ออเดอร์ล้น · โดย ผจก.แนน · ยังรับออเดอร์ที่แนบสลิปถึง 14:10 น.",
    );
  });

  it("drops the grace note after 10 minutes and flags a pause from an earlier Bangkok day", () => {
    expect(describeHotelIntakePause(closed, Date.parse(closedAt) + 10 * 60_000).detail).not.toContain("แนบสลิป");
    // 23:59 Bangkok is still the same day, 00:00 is the next one
    expect(describeHotelIntakePause(closed, Date.parse("2026-12-24T16:59:00Z")).stale).toBe(false);
    const nextDay = describeHotelIntakePause(closed, Date.parse("2026-12-24T17:00:00Z"));
    expect(nextDay.stale).toBe(true);
    expect(nextDay.detail).toContain("ปิดตั้งแต่ 24/12 14:00 น. (10 ชม. 0 นาที)");
  });

  it("carries the paid-before-pause flag only when Apps Script sends true", () => {
    const [paid, normal, odd] = normalizeLegacyOrders([
      { orderId: "MN-1", source: "HOTEL", paidBeforePause: true },
      { orderId: "MN-2", source: "HOTEL" },
      { orderId: "MN-3", source: "HOTEL", paidBeforePause: "true" },
    ]);
    expect([paid.paidBeforePause, normal.paidBeforePause, odd.paidBeforePause]).toEqual([true, false, false]);
    expect(paid.source).toBe("HOTEL");
  });
});
