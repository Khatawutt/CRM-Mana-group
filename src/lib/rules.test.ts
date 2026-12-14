import { describe, expect, it } from "vitest";
import { DEMO_TIERS, pickTier, pointsForBill } from "./membership";
import { segmentOf } from "./segments";
import { can } from "./permissions";
import { isValidThaiMobile, maskPhone, normalizePhone } from "./format";

const tiers = DEMO_TIERS.map((t, i) => ({ ...t, id: i + 1 }));
const now = new Date("2026-12-14T12:00:00Z");
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);

describe("membership", () => {
  it("picks the highest tier whose threshold is met", () => {
    expect(pickTier(tiers, 0).code).toBe("MEMBER");
    expect(pickTier(tiers, 999_999).code).toBe("MEMBER");
    expect(pickTier(tiers, 1_000_000).code).toBe("SILVER");
    expect(pickTier(tiers, 9_000_000).code).toBe("SIGNATURE");
  });

  it("earns points per whole 100 THB, rounded down", () => {
    expect(pointsForBill(99_99, { pointsPer100BahtX100: 100 })).toBe(0);
    expect(pointsForBill(1_250_00, { pointsPer100BahtX100: 100 })).toBe(12);
    expect(pointsForBill(1_250_00, { pointsPer100BahtX100: 150 })).toBe(18);
    expect(pointsForBill(1_000_00, { pointsPer100BahtX100: 0 })).toBe(0);
  });
});

describe("segments", () => {
  const base = { visits: 1, visits90d: 1, lastVisitAt: daysAgo(3), tierRank: 1, isCorporate: false };
  it("classifies by recency first", () => {
    expect(segmentOf({ ...base, lastVisitAt: daysAgo(120) }, now)).toBe("lost");
    expect(segmentOf({ ...base, lastVisitAt: daysAgo(50) }, now)).toBe("at_risk");
  });
  it("classifies active customers", () => {
    expect(segmentOf(base, now)).toBe("new");
    expect(segmentOf({ ...base, visits: 2 }, now)).toBe("returning");
    expect(segmentOf({ ...base, visits: 5, visits90d: 3 }, now)).toBe("regular");
    expect(segmentOf({ ...base, tierRank: 3 }, now)).toBe("vip");
    expect(segmentOf({ ...base, isCorporate: true }, now)).toBe("corporate");
    expect(segmentOf({ ...base, visits: 0, lastVisitAt: null }, now)).toBe("no_visit");
  });
});

describe("permissions (Spec §7)", () => {
  it("matches the role matrix", () => {
    expect(can("owner", "dashboard.all")).toBe(true);
    expect(can("owner", "customer.create")).toBe(false);
    expect(can("supervisor", "dashboard.all")).toBe(false);
    expect(can("supervisor", "dashboard.own")).toBe(true);
    expect(can("staff", "dashboard.own")).toBe(false);
    expect(can("staff", "visit.record")).toBe(true);
    expect(can("staff", "customer.viewFull")).toBe(false);
    expect(can("supervisor", "points.adjust")).toBe(false);
    expect(can("bom", "points.adjust")).toBe(true);
    expect(can("staff", "audit.view")).toBe(false);
  });
});

describe("phone", () => {
  it("normalizes and validates Thai numbers", () => {
    expect(normalizePhone("081-234-5678")).toBe("0812345678");
    expect(normalizePhone("+66 81 234 5678")).toBe("0812345678");
    expect(isValidThaiMobile("0812345678")).toBe(true);
    expect(isValidThaiMobile("12345")).toBe(false);
    expect(maskPhone("0812345678")).toBe("081-xxx-5678");
  });
});
