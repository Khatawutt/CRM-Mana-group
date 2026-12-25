import { describe, expect, it } from "vitest";
import { formatDateTime } from "./format";
import { getLineBranchConfig } from "./line";
import { can } from "./permissions";
import {
  bangkokDayRange,
  buildLineReservationMessage,
  hasNoShowWarning,
  isActiveReservationStatus,
  isDuplicateReservationWindow,
  parseBangkokDateTime,
  seatingZonesForBranch,
} from "./reservations";

describe("reservations helpers", () => {
  it("parses HTML datetime-local as Asia/Bangkok (+07:00) without UTC drift", () => {
    const dt = parseBangkokDateTime("2026-12-20T19:00");
    expect(dt?.toISOString()).toBe("2026-12-20T12:00:00.000Z");
    expect(parseBangkokDateTime("2026-12-20T12:00:00Z")?.toISOString()).toBe("2026-12-20T12:00:00.000Z");
    expect(parseBangkokDateTime("not-a-date")).toBeNull();
  });
  it("computes Bangkok calendar day bounds accurately across UTC midnight", () => {
    // 2026-12-20 01:30 BKK = 2026-12-19 18:30 UTC
    const now = new Date("2026-12-19T18:30:00.000Z");
    const today = bangkokDayRange(0, now);
    expect(today.dateKey).toBe("2026-12-20");
    expect(today.start.toISOString()).toBe("2026-12-19T17:00:00.000Z");
    expect(today.end.toISOString()).toBe("2026-12-20T17:00:00.000Z");

    const tomorrow = bangkokDayRange(1, now);
    expect(tomorrow.dateKey).toBe("2026-12-21");
  });

  it("detects duplicate reservation windows within ±2 hours", () => {
    const base = new Date("2026-12-20T11:00:00.000Z");
    expect(isDuplicateReservationWindow(base, new Date("2026-12-20T12:30:00.000Z"))).toBe(true);
    expect(isDuplicateReservationWindow(base, new Date("2026-12-20T14:00:00.000Z"))).toBe(false);
  });

  it("flags repeat no-show warning at 2+ occurrences", () => {
    expect(hasNoShowWarning(0)).toBe(false);
    expect(hasNoShowWarning(1)).toBe(false);
    expect(hasNoShowWarning(2)).toBe(true);
    expect(isActiveReservationStatus("confirmed")).toBe(true);
    expect(isActiveReservationStatus("cancelled")).toBe(false);
  });

  it("formats confirmation and reminder LINE messages", () => {
    const confirmMsg = buildLineReservationMessage({
      type: "confirmed",
      branchName: "MANA Garden",
      guestName: "สมชาย",
      reservedFor: new Date("2026-12-20T10:00:00.000Z"),
      partySize: 4,
      seatingZone: "บ้านปิติ",
      timeSlot: "17:00 - 19:00",
      externalCode: "MN-261220-001",
    });
    expect(confirmMsg).toContain("ยืนยันการจองโต๊ะ — MANA Garden");
    expect(confirmMsg).toContain("MN-261220-001");
    expect(confirmMsg).toContain("4 ท่าน");
    expect(confirmMsg).toContain("บ้านปิติ");

    const reminderMsg = buildLineReservationMessage({
      type: "reminder",
      branchName: "MANA Ratchayothin",
      guestName: "สมหญิง",
      reservedFor: new Date("2026-12-20T12:00:00.000Z"),
      partySize: 2,
    });
    expect(reminderMsg).toContain("แจ้งเตือนใกล้ถึงเวลานัด");
  });

  it("formats reservation timestamps in Asia/Bangkok timezone and isolates branch LINE/zones/RBAC", () => {
    // 2026-12-20T12:00:00Z must render as 19:00 Bangkok time, never 12:00 UTC
    expect(formatDateTime(new Date("2026-12-20T12:00:00.000Z"))).toContain("19:00");

    // Branch LINE configs must never fall back to central LINE_CHANNEL_ACCESS_TOKEN
    const prevCentral = process.env.LINE_CHANNEL_ACCESS_TOKEN;
    const prevGarden = process.env.LINE_GARDEN_CHANNEL_ACCESS_TOKEN;
    try {
      process.env.LINE_CHANNEL_ACCESS_TOKEN = "central-oa-token";
      delete process.env.LINE_GARDEN_CHANNEL_ACCESS_TOKEN;
      expect(getLineBranchConfig("garden").channelAccessToken).toBeUndefined();
    } finally {
      if (prevCentral === undefined) delete process.env.LINE_CHANNEL_ACCESS_TOKEN;
      else process.env.LINE_CHANNEL_ACCESS_TOKEN = prevCentral;
      if (prevGarden === undefined) delete process.env.LINE_GARDEN_CHANNEL_ACCESS_TOKEN;
      else process.env.LINE_GARDEN_CHANNEL_ACCESS_TOKEN = prevGarden;
    }

    // Owner is read-only on reservations and KDS
    expect(can("owner", "reservations.view")).toBe(true);
    expect(can("owner", "reservations.manage")).toBe(false);
    expect(can("staff", "reservations.manage")).toBe(true);
    expect(can("staff", "kds.manage")).toBe(false);
    expect(can("supervisor", "kds.manage")).toBe(true);

    // Branch-scoped seating zones do not mix branches
    expect(seatingZonesForBranch("GARDEN")).toContain("บ้านปิติ (Baan Piti)");
    expect(seatingZonesForBranch("GARDEN")).not.toContain("ห้องแอร์ (Ratchayothin)");
    expect(seatingZonesForBranch("RATCHAYOTHIN")).toContain("ห้องแอร์ (Ratchayothin)");
  });
});
