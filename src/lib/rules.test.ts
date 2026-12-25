import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { MANA_REWARDS, MANA_TIERS, bangkokToday, canReverseRedemption, pickTier, pointsForBill, redeemBlocker, reviewTier } from "./membership";
import { segmentOf } from "./segments";
import { can } from "./permissions";
import { isValidThaiMobile, maskPhone, normalizePhone } from "./format";
import { couponBlocker, generateCouponCode } from "./campaigns";
import { escapeCsvCell, toCsv } from "./csv";
import { parsePosTransaction } from "./pos";
import { averageClvSatang, campaignConversionRate, cateringWinRate, redemptionRate } from "./spec-modules";
import { verifyApiKey, verifyLineSignature } from "./api-auth";
import { extractThaiPhoneFromText, isPointInquiryText, resolveLineBranchSlug } from "./line";
import { parseFoodStoryCsv } from "./foodstory-import";

const tiers = MANA_TIERS.map((t, i) => ({ ...t, id: i + 1 }));
const now = new Date("2026-12-14T12:00:00Z");
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);

describe("membership", () => {
  it("picks the tier from 2-year spending (poster thresholds)", () => {
    expect(pickTier(tiers, 0).code).toBe("LAVENDER");
    expect(pickTier(tiers, 1_999_999).code).toBe("LAVENDER"); // 19,999.99 THB
    expect(pickTier(tiers, 2_000_000).code).toBe("OLIVE"); // 20,000 THB
    expect(pickTier(tiers, 4_999_999).code).toBe("OLIVE");
    expect(pickTier(tiers, 5_000_000).code).toBe("SAGE"); // 50,000 THB
  });

  it("earns 1 point per 25 THB, rounded down", () => {
    const rate = { satangPerPoint: 2_500 };
    expect(pointsForBill(2_499, rate)).toBe(0);
    expect(pointsForBill(2_500, rate)).toBe(1);
    expect(pointsForBill(125_000, rate)).toBe(50); // 1,250 THB
    expect(pointsForBill(19_900, rate)).toBe(7); // 199 THB
    expect(pointsForBill(100_000, { satangPerPoint: 0 })).toBe(0);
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

describe("tier review", () => {
  const [lav, olive, sage] = tiers;
  it("uses soft landing (max 1 tier down per review, e.g. SAGE → OLIVE even at 0 spend)", () => {
    const r = reviewTier(tiers, sage.id, 0, 0);
    expect(r.move).toBe("down");
    expect(r.target.code).toBe("OLIVE");
    expect(r.dropsTo?.code).toBe("LAVENDER");
  });
  it("flags downgrades from OLIVE to LAVENDER when 2-year spend has rolled off", () => {
    const r = reviewTier(tiers, olive.id, 500_000, 500_000);
    expect(r.move).toBe("down");
    expect(r.target.code).toBe("LAVENDER");
    expect(r.dropsTo).toBeNull();
  });
  it("flags missed upgrades and keeps steady members", () => {
    expect(reviewTier(tiers, lav.id, 5_000_000, 5_000_000).move).toBe("up");
    expect(reviewTier(tiers, olive.id, 2_500_000, 2_500_000).move).toBe("same");
  });
  it("warns before the tier drops and says how much keeps it", () => {
    // OLIVE today (25,000) but only 12,000 stays in the window 30 days from now.
    const r = reviewTier(tiers, olive.id, 2_500_000, 1_200_000);
    expect(r.move).toBe("same");
    expect(r.dropsTo?.code).toBe("LAVENDER");
    expect(r.keepGapSatang).toBe(800_000); // 8,000 THB
  });
  it("never warns about the entry tier", () => {
    expect(reviewTier(tiers, lav.id, 100_000, 0).dropsTo).toBeNull();
  });
});

describe("redemption", () => {
  const ice = { ...MANA_REWARDS[0], active: true }; // 100 pt, valid until 2027-12-31

  it("allows redeeming with enough points before the promotion ends", () => {
    expect(redeemBlocker(ice, 100, "2026-12-17")).toBeNull();
    expect(redeemBlocker(ice, 450, "2027-01-01")).toBeNull(); // valid through launch year 2570
    expect(redeemBlocker(ice, 450, "2027-12-31")).toBeNull(); // last day still valid
  });

  it("blocks when points are short, expired or inactive", () => {
    expect(redeemBlocker(ice, 99, "2026-12-17")).toContain("ขาดอีก 1");
    expect(redeemBlocker(ice, 500, "2028-01-01")).toContain("หมดเขต");
    expect(redeemBlocker({ ...ice, active: false }, 500, "2026-12-17")).toContain("ปิด");
    expect(redeemBlocker({ ...ice, validUntil: null }, 100, "2030-01-01")).toBeNull();
  });

  it("uses the Thai calendar day", () => {
    expect(bangkokToday(new Date("2026-12-31T16:59:00Z"))).toBe("2026-12-31"); // 23:59 BKK
    expect(bangkokToday(new Date("2026-12-31T17:00:00Z"))).toBe("2027-01-01"); // 00:00 BKK
    expect(canReverseRedemption(new Date("2026-12-17T02:00:00Z"), new Date("2026-12-17T16:00:00Z"))).toBe(true);
    expect(canReverseRedemption(new Date("2026-12-17T02:00:00Z"), new Date("2026-12-17T17:30:00Z"))).toBe(false);
  });

  it("lets every counter role redeem but only supervisor/BOM cancel", () => {
    expect(can("staff", "points.redeem")).toBe(true);
    expect(can("owner", "points.redeem")).toBe(false);
    expect(can("staff", "points.reverseRedeem")).toBe(false);
    expect(can("supervisor", "points.reverseRedeem")).toBe(true);
  });
});

describe("phase 2 & 3 rules", () => {
  it("enforces new permissions for approvals, users, campaigns, and exports", () => {
    expect(can("supervisor", "points.requestAdjust")).toBe(true);
    expect(can("staff", "points.requestAdjust")).toBe(false);
    expect(can("bom", "users.manage")).toBe(true);
    expect(can("owner", "users.manage")).toBe(false);
    expect(can("bom", "audit.view")).toBe(true);
    expect(can("owner", "audit.view")).toBe(false);
    expect(can("bom", "automation.manage")).toBe(true);
    expect(can("owner", "automation.manage")).toBe(false);
    expect(can("owner", "dashboard.all")).toBe(true);
    expect(can("supervisor", "users.manage")).toBe(false);
    expect(can("bom", "campaigns.manage")).toBe(true);
    expect(can("staff", "campaigns.manage")).toBe(false);
    expect(can("staff", "coupons.redeem")).toBe(true);
    expect(can("staff", "export.data")).toBe(false);
    expect(can("supervisor", "export.data")).toBe(true);
  });

  it("validates campaign coupons and generates deterministic codes", () => {
    expect(couponBlocker({ status: "active", expiresAt: "2026-12-31" }, "2026-12-17")).toBeNull();
    expect(couponBlocker({ status: "active", expiresAt: "2026-12-31" }, "2027-01-01")).toContain("หมดอายุ");
    expect(couponBlocker({ status: "used", expiresAt: null }, "2026-12-17")).toContain("ใช้ไปแล้ว");
    expect(generateCouponCode("welcome-12", 42)).toBe("WELCOME1-00042");
  });

  it("escapes CSV cells with BOM and guards against formula injection", () => {
    expect(escapeCsvCell("a,b")).toBe('"a,b"');
    expect(escapeCsvCell("=SUM(A1:A2)")).toBe("'=SUM(A1:A2)");
    const csv = toCsv(["Name", "Note"], [["สมชาย", 'ชอบ "Latte"']]);
    expect(csv.startsWith("\uFEFFName,Note\r\n")).toBe(true);
    expect(csv).toContain('สมชาย,"ชอบ ""Latte"""');
  });

  it("normalizes POS transaction payloads", () => {
    const ok = parsePosTransaction({
      branchCode: "garden",
      billNo: "POS-999",
      netAmountBaht: 1250,
      phone: "+66 81-234-5678",
      memberCode: "mana-000001",
    });
    expect(ok.success).toBe(true);
    if (ok.success) {
      expect(ok.data.branchCode).toBe("GARDEN");
      expect(ok.data.phone).toBe("0812345678");
      expect(ok.data.memberCode).toBe("MANA-000001");
    }
    expect(parsePosTransaction({ branchCode: "GARDEN", billNo: "X", netAmountBaht: -10 }).success).toBe(false);
  });

  it("computes Spec v1.0 intelligence KPIs and P1/P2 permissions", () => {
    expect(cateringWinRate(3, 1)).toBe(0.75);
    expect(cateringWinRate(0, 0)).toBeNull();
    expect(redemptionRate(2, 10)).toBe(0.2);
    expect(redemptionRate(0, 0)).toBeNull();
    expect(campaignConversionRate(3, 8)).toBe(0.375);
    expect(campaignConversionRate(0, 0)).toBeNull();
    expect(averageClvSatang(1_000_000, 4)).toBe(250_000);
    expect(can("staff", "reservations.manage")).toBe(true);
    expect(can("staff", "catering.manage")).toBe(false);
    expect(can("supervisor", "feedback.manage")).toBe(true);
    expect(can("bom", "automation.manage")).toBe(true);
    expect(can("supervisor", "automation.manage")).toBe(false);
  });

  it("verifies API keys and LINE webhook HMAC-SHA256 signatures in constant time", () => {
    expect(verifyApiKey("secret-123", "secret-123")).toBe(true);
    expect(verifyApiKey("secret-124", "secret-123")).toBe(false);
    expect(verifyApiKey(null, "secret-123")).toBe(false);
    expect(verifyApiKey("secret-123", "")).toBe(false);

    const body = JSON.stringify({ events: [{ type: "follow" }] });
    const secret = "line-channel-secret-demo";
    const validSig = createHmac("sha256", secret).update(body).digest("base64");
    expect(verifyLineSignature(body, validSig, secret)).toBe(true);
    expect(verifyLineSignature(body, "invalid-sig", secret)).toBe(false);
    expect(verifyLineSignature(body, null, secret)).toBe(false);
  });
});

describe("LINE OA & FoodStory CSV helpers", () => {
  it("resolves branch slugs and parses LINE chat messages", () => {
    expect(resolveLineBranchSlug("garden")).toBe("garden");
    expect(resolveLineBranchSlug("Ratchayothin")).toBe("ratchayothin");
    expect(resolveLineBranchSlug("unknown")).toBeNull();

    expect(extractThaiPhoneFromText("เบอร์ 081-234-5678 ครับ")).toBe("0812345678");
    expect(extractThaiPhoneFromText("+66 89 111 2222")).toBe("0891112222");
    expect(extractThaiPhoneFromText("สวัสดีครับ")).toBeNull();

    expect(isPointInquiryText("เช็กแต้มหน่อยครับ")).toBe(true);
    expect(isPointInquiryText("ดูคูปอง")).toBe(true);
    expect(isPointInquiryText("จองโต๊ะ 4 คน")).toBe(false);
  });

  it("parses Thai and English FoodStory sales CSV exports", () => {
    const csv = `\uFEFFเลขที่บิล,วันที่,ยอดสุทธิ,เบอร์โทร,จำนวนลูกค้า\nB001,19/12/2569 12:30,"1,250.50",081-234-5678,3\nB002,2026-12-19,500,,2\n,2026-12-19,0,,1\n`;
    const res = parseFoodStoryCsv(csv);
    expect(res.error).toBeUndefined();
    expect(res.rows).toHaveLength(2);
    expect(res.skipped).toBe(1);
    expect(res.rows[0]).toMatchObject({ billNo: "B001", netAmountBaht: 1250.5, phone: "0812345678", guests: 3 });
    expect(res.rows[0].occurredAt.getUTCFullYear()).toBe(2026);
    expect(res.rows[1]).toMatchObject({ billNo: "B002", netAmountBaht: 500, phone: null, guests: 2 });
  });
});
