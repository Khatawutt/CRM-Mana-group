import { describe, expect, it } from "vitest";
import {
  bangkokCurrentYearMonth,
  bangkokTodayDateKey,
  computeMonthlySalesFromOrders,
  getLegacyKdsBranchConfig,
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
