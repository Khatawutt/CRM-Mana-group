import { describe, expect, it } from "vitest";
import { computeKdsTiming, formatScheduledLabel, scheduledDueAtMs, slotStartHm } from "./kds-timing";

const bkk = (iso: string) => Date.parse(`${iso}+07:00`);

describe("slotStartHm", () => {
  it("reads the start of a slot range", () => {
    expect(slotStartHm("11:00 - 13:00")).toEqual({ hh: 11, mm: 0 });
    expect(slotStartHm("รอบ 17.30 น.")).toEqual({ hh: 17, mm: 30 });
  });
  it("falls back to midnight when missing or invalid", () => {
    expect(slotStartHm(null)).toEqual({ hh: 0, mm: 0 });
    expect(slotStartHm("ทั้งวัน")).toEqual({ hh: 0, mm: 0 });
    expect(slotStartHm("27:99")).toEqual({ hh: 0, mm: 0 });
  });
});

describe("scheduledDueAtMs", () => {
  it("uses Bangkok wall-clock time", () => {
    expect(scheduledDueAtMs({ pickupDate: "2026-12-22", pickupSlot: "11:00 - 13:00" })).toBe(bkk("2026-12-22T11:00:00"));
  });
  it("is null without a valid date", () => {
    expect(scheduledDueAtMs({ pickupDate: null, pickupSlot: "11:00" })).toBeNull();
    expect(scheduledDueAtMs({ pickupDate: "22/12/2026", pickupSlot: "11:00" })).toBeNull();
  });
});

describe("computeKdsTiming", () => {
  const booking = {
    requestedAt: "2026-12-21T04:18:00.000Z", // booked 11:18 Bangkok on 21 Dec
    pickupDate: "2026-12-22",
    pickupSlot: "11:00 - 13:00",
  };

  it("does not count a next-day pre-order as late on the day it was booked", () => {
    const timing = computeKdsTiming(booking, bkk("2026-12-21T16:38:00"));
    expect(timing.phase).toBe("scheduled");
    if (timing.phase === "scheduled") expect(timing.prepSoon).toBe(false);
  });

  it("flags prep-soon within an hour of the slot", () => {
    const timing = computeKdsTiming(booking, bkk("2026-12-22T10:15:00"));
    expect(timing).toMatchObject({ phase: "scheduled", minutesUntilDue: 45, prepSoon: true });
  });

  it("starts the running timer at the slot start", () => {
    expect(computeKdsTiming(booking, bkk("2026-12-22T11:00:00"))).toEqual({ phase: "running", elapsedMinutes: 0, level: "ok" });
    expect(computeKdsTiming(booking, bkk("2026-12-22T11:10:00"))).toMatchObject({ elapsedMinutes: 10, level: "warn" });
    expect(computeKdsTiming(booking, bkk("2026-12-22T11:20:00"))).toMatchObject({ elapsedMinutes: 20, level: "late" });
  });

  it("times unscheduled tickets from requestedAt", () => {
    const hotel = { requestedAt: "2026-12-21T09:00:00.000Z", pickupDate: null, pickupSlot: null };
    expect(computeKdsTiming(hotel, Date.parse("2026-12-21T09:25:00.000Z"))).toEqual({ phase: "running", elapsedMinutes: 25, level: "late" });
  });

  it("treats an unparseable requestedAt as zero elapsed", () => {
    const bad = { requestedAt: "not-a-date", pickupDate: null, pickupSlot: null };
    expect(computeKdsTiming(bad, Date.now())).toEqual({ phase: "running", elapsedMinutes: 0, level: "ok" });
  });
});

describe("formatScheduledLabel", () => {
  const now = bkk("2026-12-21T16:38:00");
  it("counts down on the same day", () => {
    expect(formatScheduledLabel(bkk("2026-12-21T17:23:00"), now)).toBe("อีก 45 นาที");
    expect(formatScheduledLabel(bkk("2026-12-21T18:43:00"), now)).toBe("อีก 2 ชม. 5 นาที");
    expect(formatScheduledLabel(bkk("2026-12-21T19:38:00"), now)).toBe("อีก 3 ชม.");
  });
  it("names tomorrow and later dates", () => {
    expect(formatScheduledLabel(bkk("2026-12-22T11:00:00"), now)).toBe("พรุ่งนี้ 11:00");
    expect(formatScheduledLabel(bkk("2026-12-24T11:00:00"), now)).toBe("24/12 11:00");
  });
  it("uses the Bangkok calendar near midnight UTC", () => {
    // 23:30 Bangkok on 21 Dec is 16:30 UTC; 00:30 Bangkok on 22 Dec is still "tomorrow".
    expect(formatScheduledLabel(bkk("2026-12-22T00:30:00"), bkk("2026-12-21T23:30:00"))).toBe("พรุ่งนี้ 00:30");
  });
});
