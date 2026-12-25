import { describe, expect, it } from "vitest";
import { issueCsrfToken, verifyCsrfToken } from "./csrf";
import { can } from "./permissions";

const TEST_SECRET = "test-secret-key-at-least-16-chars";

describe("kds csrf tokens", () => {
  it("verifies a valid token for the same user", () => {
    const now = 1_700_000_000_000;
    const { token } = issueCsrfToken(42, now, TEST_SECRET);
    expect(verifyCsrfToken(token, 42, now + 1000, TEST_SECRET)).toBe(true);
  });

  it("rejects a token for a different user", () => {
    const now = 1_700_000_000_000;
    const { token } = issueCsrfToken(42, now, TEST_SECRET);
    expect(verifyCsrfToken(token, 99, now + 1000, TEST_SECRET)).toBe(false);
  });

  it("rejects an expired token", () => {
    const now = 1_700_000_000_000;
    const { token } = issueCsrfToken(42, now, TEST_SECRET);
    expect(verifyCsrfToken(token, 42, now + 16 * 60 * 1000, TEST_SECRET)).toBe(false);
  });

  it("rejects tampered tokens and missing secrets", () => {
    const now = 1_700_000_000_000;
    const { token } = issueCsrfToken(42, now, TEST_SECRET);
    expect(verifyCsrfToken(`${token}x`, 42, now, TEST_SECRET)).toBe(false);
    expect(verifyCsrfToken(null, 42, now, TEST_SECRET)).toBe(false);
    expect(verifyCsrfToken(token, 42, now, "")).toBe(false);
  });
});

describe("kds permissions", () => {
  it("keeps owner read-only while allowing staff/supervisor/bom transitions", () => {
    expect(can("owner", "kds.view")).toBe(true);
    expect(can("owner", "kds.transition")).toBe(false);
    expect(can("staff", "kds.view")).toBe(true);
    expect(can("staff", "kds.transition")).toBe(true);
    expect(can("supervisor", "kds.transition")).toBe(true);
    expect(can("bom", "kds.transition")).toBe(true);
  });
});
