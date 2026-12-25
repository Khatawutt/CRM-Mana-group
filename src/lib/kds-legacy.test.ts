import { describe, expect, it } from "vitest";
import {
  bangkokCurrentYearMonth,
  bangkokTodayDateKey,
  computeMonthlySalesFromOrders,
  driveSlipPreviewUrl,
  earlyArrivalDate,
  extractBookingDisplayFields,
  extractReservationIsoDate,
  filterReservationsByPeriod,
  getBangkokMonthCalendarGrid,
  getBangkokWeekDates,
  getLegacyKdsBranchConfig,
  isFutureScheduledOrder,
  reservationKitchenTiming,
  isValidSlipUrl,
  normalizeLegacyOrders,
  translateLegacyKdsError,
} from "./kds-legacy";
import { can } from "./permissions";

describe("kds legacy bridge helpers", () => {
  it("provides default Ratchayothin Sheets & Apps Script URLs only in production mode", () => {
    const prodRatch = getLegacyKdsBranchConfig("RATCHAYOTHIN", true);
    expect(prodRatch.scriptUrl).toContain("script.google.com/macros/s/");
    expect(prodRatch.sheetUrl).toContain("docs.google.com/spreadsheets/d/");

    const devRatch = getLegacyKdsBranchConfig("RATCHAYOTHIN", false);
    expect(devRatch.scriptUrl).toBeNull();
    expect(devRatch.sheetUrl).toBeNull();
  });

  it("translates Apps Script sales closing errors to Thai", () => {
    expect(translateLegacyKdsError("Cannot close sales while 3 order(s) are pending")).toContain("3 ออเดอร์");
    expect(translateLegacyKdsError("2 completed order(s) have no valid price")).toContain("2 ออเดอร์");
    expect(translateLegacyKdsError("KDS authorization failed")).toContain("รหัสผู้จัดการไม่ถูกต้อง");
    expect(translateLegacyKdsError("Supervisor authorization failed")).toContain("รหัสหัวหน้างานไม่ถูกต้อง");
    expect(translateLegacyKdsError("Cancellation reason is required")).toContain("ระบุสาเหตุการยกเลิก");
  });

  it("extracts complete 4 reservation fields and Drive slip preview safely", () => {
    const orders = normalizeLegacyOrders([
      {
        orderId: "RT-261221-002",
        room: "จอง RT-261221-002",
        name: "คุณ ทิว · โทร 0812345678",
        phone: "0812345678",
        source: "RESERVATION",
        queueNo: "R-001",
        status: "Pending",
        slip: "https://drive.google.com/file/d/SLIP99/view",
        bookingMeta: JSON.stringify({
          bookingCode: "RT-261221-002",
          dmy: "23/12/2026",
          slot: "18:00 - 20:00",
          guests: 2,
          tables: 1,
          zone: "ห้องแอร์",
          preorder: false,
          tableOnly: true,
          minSpend: 300,
        }),
        items: [
          {
            name: "📅 วันที่ 23/12/2026 เวลา 18:00 - 20:00 (2 ท่าน · ห้องแอร์) [การสั่งล่วงหน้า: ไม่ได้สั่งอาหารล่วงหน้า]",
            quantity: 1,
            rowIndex: 8,
            status: "Pending",
            station: "BAR",
          },
        ],
      },
    ]);
    expect(orders[0].source).toBe("RESERVATION");
    expect(orders[0].queueNo).toBe("R-001");
    expect(orders[0].items[0].station).toBe("BAR");
    const fields = extractBookingDisplayFields(orders[0]);
    expect(fields.guestName).toBe("คุณ ทิว");
    expect(fields.phone).toBe("0812345678");
    expect(fields.dateTime).toBe("23/12/2026 · 18:00 - 20:00");
    expect(fields.hasPreorder).toBe(false);
    expect(fields.preorderLabel).toContain("ไม่ได้สั่งอาหารล่วงหน้า");
    expect(driveSlipPreviewUrl(orders[0].slip)).toBe("https://drive.google.com/file/d/SLIP99/preview");

    const multiTab = normalizeLegacyOrders([
      { orderId: "CK-001", sheetName: "Cookie Orders", source: "COOKIE", queueNo: "C-001", room: "Cookie CK-001", status: "Pending" },
      { orderId: "CAT-001", sheetName: "Catering Orders", source: "CATERING", queueNo: "K-001", room: "Catering CAT-001", status: "Pending" },
    ]);
    expect(multiTab[0].source).toBe("COOKIE");
    expect(multiTab[0].sheetName).toBe("Cookie Orders");
    expect(multiTab[1].source).toBe("CATERING");
    expect(multiTab[1].sheetName).toBe("Catering Orders");
  });

  it("filters reservations accurately across Day, Week, and Month schedule views", () => {
    const orders = normalizeLegacyOrders([
      {
        orderId: "RT-DAY-1",
        room: "จอง RT-DAY-1",
        source: "RESERVATION",
        status: "Scheduled",
        bookingMeta: { dmy: "23/12/2026", slot: "19:00 - 21:00", guests: 4, preorder: false },
      },
      {
        orderId: "RT-DAY-2",
        room: "จอง RT-DAY-2",
        source: "RESERVATION",
        status: "Pending",
        bookingMeta: { dmy: "23/12/2026", slot: "11:00 - 13:00", guests: 2, preorder: true },
      },
      {
        orderId: "RT-WEEK-1",
        room: "จอง RT-WEEK-1",
        source: "RESERVATION",
        status: "Scheduled",
        bookingMeta: { iso: "2026-12-27", slot: "17:00 - 19:00", guests: 2, preorder: false },
      },
      {
        orderId: "RT-MONTH-1",
        room: "จอง RT-MONTH-1",
        source: "RESERVATION",
        status: "Scheduled",
        bookingMeta: { dmy: "31/12/2026", slot: "19:00 - 21:00", guests: 6, preorder: false },
      },
      {
        orderId: "RT-DONE",
        room: "จอง RT-DONE",
        source: "RESERVATION",
        status: "Completed",
        bookingMeta: { dmy: "23/12/2026", slot: "13:00 - 15:00", guests: 2, preorder: false },
      },
      {
        orderId: "MN-HOTEL-1",
        room: "2501",
        source: "HOTEL",
        status: "Preparing",
      },
    ]);

    expect(extractReservationIsoDate(orders[0])).toBe("2026-12-23");
    expect(isFutureScheduledOrder(orders[3], "2026-12-23")).toBe(true);
    expect(isFutureScheduledOrder(orders[1], "2026-12-23")).toBe(false);

    // Day view (sorted by slot: 11:00 before 19:00, excludes completed unless includeClosed=true)
    const dayList = filterReservationsByPeriod(orders, "day", "2026-12-23", false);
    expect(dayList.map((o) => o.orderId)).toEqual(["RT-DAY-2", "RT-DAY-1"]);
    const dayAll = filterReservationsByPeriod(orders, "day", "2026-12-23", true);
    expect(dayAll.map((o) => o.orderId)).toEqual(["RT-DAY-2", "RT-DONE", "RT-DAY-1"]);

    // Week view (Mon 2026-12-21 .. Sun 2026-12-27) includes Dec 23 & Dec 27, excludes Dec 31
    const weekDates = getBangkokWeekDates("2026-12-23");
    expect(weekDates[0]).toBe("2026-12-21");
    expect(weekDates[6]).toBe("2026-12-27");
    const weekList = filterReservationsByPeriod(orders, "week", "2026-12-23", false);
    expect(weekList.map((o) => o.orderId)).toEqual(["RT-DAY-2", "RT-DAY-1", "RT-WEEK-1"]);

    // Month view (Dec 2026) includes Dec 23, Dec 27, and Dec 31; excludes Hotel orders
    const monthList = filterReservationsByPeriod(orders, "month", "2026-12-23", false);
    expect(monthList.map((o) => o.orderId)).toEqual(["RT-DAY-2", "RT-DAY-1", "RT-WEEK-1", "RT-MONTH-1"]);
    const grid = getBangkokMonthCalendarGrid(2026, 12);
    expect(grid.length % 7).toBe(0);
    expect(grid.filter((c) => c.inMonth)).toHaveLength(31);
  });

  it("allows only HTTPS Google Drive/Docs slip URLs", () => {
    expect(isValidSlipUrl("https://drive.google.com/file/d/abc/view")).toBe("https://drive.google.com/file/d/abc/view");
    expect(isValidSlipUrl("javascript:alert(1)")).toBe("");
    expect(isValidSlipUrl("https://evil.example/slip.jpg")).toBe("");
  });

  it("normalizes raw Google Sheets order rows safely", () => {
    const orders = normalizeLegacyOrders([
      {
        OrderID: "MN26-01",
        Room: "2504 (Linda)",
        "Menu Details": "Pad Thai (x2)",
        Price: "280",
        Status: "Pending",
        rowIndex: 4,
        Slip: "https://drive.google.com/file/d/123/view",
      },
    ]);
    expect(orders).toHaveLength(1);
    expect(orders[0].orderId).toBe("MN26-01");
    expect(orders[0].room).toBe("2504 (Linda)");
    expect(orders[0].rowIndex).toBe(4);
    expect(orders[0].slip).toContain("drive.google.com");
  });

  it("computes Bangkok date and year-month across UTC boundary", () => {
    const utcLate = new Date("2026-12-31T18:30:00.000Z"); // 2027-01-01 01:30 BKK
    expect(bangkokTodayDateKey(utcLate)).toBe("2027-01-01");
    expect(bangkokCurrentYearMonth(utcLate)).toEqual({ year: 2027, month: 1 });
  });

  it("computes monthly sales summary accurately from legacy orders fallback", () => {
    const orders = normalizeLegacyOrders([
      {
        OrderID: "O-1",
        Room: "201",
        Price: "350",
        Status: "Completed",
        Payment: "PromptPay",
        createdAt: "2026-12-05T10:00:00.000Z", // Dec 05 BKK
      },
      {
        OrderID: "O-2",
        Room: "202",
        Price: "150",
        Status: "Completed",
        Payment: "Cash",
        createdAt: "2026-12-05T18:00:00.000Z", // Dec 06 01:00 BKK
      },
      {
        OrderID: "O-3",
        Room: "203",
        Price: "200",
        Status: "Cancelled",
        createdAt: "2026-12-06T05:00:00.000Z",
      },
      {
        OrderID: "O-4",
        Room: "204",
        Price: "999",
        Status: "Completed",
        Payment: "Cash",
        createdAt: "2026-11-29T10:00:00.000Z", // Different month
      },
    ]);
    const summary = computeMonthlySalesFromOrders(orders, 2026, 12);
    expect(summary.totalSales).toBe(500);
    expect(summary.completedOrderCount).toBe(2);
    expect(summary.cancelledOrderCount).toBe(1);
    expect(summary.pendingOrderCount).toBe(0);
    expect(summary.paymentTotals).toEqual({ PromptPay: 350, Cash: 150 });
    expect(summary.dailyBreakdown).toEqual([
      { day: "05", total: 350, completed: 1 },
      { day: "06", total: 150, completed: 1 },
    ]);
  });
});

describe("kds supervisor management permissions", () => {
  it("grants supervisor and bom management rights while keeping owner read-only and staff kitchen-only", () => {
    expect(can("supervisor", "kds.manage")).toBe(true);
    expect(can("supervisor", "kds.reports")).toBe(true);
    expect(can("bom", "kds.manage")).toBe(true);
    expect(can("bom", "kds.reports")).toBe(true);
    expect(can("owner", "kds.reports")).toBe(true);
    expect(can("owner", "kds.manage")).toBe(false);
    expect(can("staff", "kds.manage")).toBe(false);
    expect(can("staff", "kds.reports")).toBe(false);
  });
});

describe("earlyArrivalDate", () => {
  const booking = (source: string, iso: string) =>
    normalizeLegacyOrders([{ orderId: source === "HOTEL" ? "MN-1" : "RT-1", source, status: "Scheduled", menu: "x", bookingMeta: { iso } }])[0];

  it("flags only bookings whose day has not come", () => {
    expect(earlyArrivalDate(booking("RESERVATION", "2026-12-27"), "2026-12-25")).toBe("2026-12-27");
    expect(earlyArrivalDate(booking("RESERVATION", "2026-12-25"), "2026-12-25")).toBe("");
    expect(earlyArrivalDate(booking("HOTEL", "2026-12-27"), "2026-12-25")).toBe("");
  });
});

describe("reservationKitchenTiming", () => {
  const nowMs = Date.parse("2026-12-26T17:30:00+07:00");
  const order = (over: Record<string, unknown> = {}) =>
    normalizeLegacyOrders([
      {
        orderId: "RT-1",
        room: "จอง A",
        status: "Preparing",
        createdAt: "2026-12-25T10:00:00+07:00",
        bookingMeta: { dmy: "26/12/2026", slot: "19:00 - 21:00" },
        ...over,
      },
    ])[0];

  it("counts down before the slot instead of running from booking time", () => {
    expect(reservationKitchenTiming(order(), nowMs)).toMatchObject({ phase: "scheduled", minutesUntilDue: 90 });
  });
  it("runs from the slot start once it arrives", () => {
    const at = Date.parse("2026-12-26T19:12:00+07:00");
    expect(reservationKitchenTiming(order(), at)).toEqual({ phase: "running", elapsedMinutes: 12, level: "warn" });
  });
  it("leaves unconfirmed, non-booking and slot-less orders on the order-time timer", () => {
    expect(reservationKitchenTiming(order({ status: "Pending" }), nowMs)).toBeNull();
    expect(reservationKitchenTiming(order({ orderId: "H-1", room: "501", bookingMeta: null }), nowMs)).toBeNull();
    expect(reservationKitchenTiming(order({ bookingMeta: { dmy: "26/12/2026" } }), nowMs)).toBeNull();
  });
});
