import { describe, expect, it } from "vitest";
import {
  bangkokCurrentYearMonth,
  bangkokTodayDateKey,
  getLegacyKdsBranchConfig,
  isValidSlipUrl,
  normalizeLegacyOrders,
  translateLegacyKdsError,
} from "./kds-legacy";
import { can } from "./permissions";

describe("kds legacy bridge helpers", () => {
  it("provides default Ratchayothin Sheets & Apps Script URLs", () => {
    const ratch = getLegacyKdsBranchConfig("RATCHAYOTHIN");
    expect(ratch.scriptUrl).toContain("script.google.com/macros/s/");
    expect(ratch.sheetUrl).toContain("docs.google.com/spreadsheets/d/");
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
