import { afterEach, describe, expect, it } from "vitest";
import { authorizeBranchQueueKey, canMutateQueue, canReadQueue, hasSameOrigin } from "./kds-auth";

const original = {
  shared: process.env.INTEGRATION_API_KEY,
  garden: process.env.INTEGRATION_API_KEY_GARDEN,
  ratcha: process.env.INTEGRATION_API_KEY_RATCHAYOTHIN,
};

afterEach(() => {
  if (original.shared === undefined) delete process.env.INTEGRATION_API_KEY;
  else process.env.INTEGRATION_API_KEY = original.shared;
  if (original.garden === undefined) delete process.env.INTEGRATION_API_KEY_GARDEN;
  else process.env.INTEGRATION_API_KEY_GARDEN = original.garden;
  if (original.ratcha === undefined) delete process.env.INTEGRATION_API_KEY_RATCHAYOTHIN;
  else process.env.INTEGRATION_API_KEY_RATCHAYOTHIN = original.ratcha;
});

describe("KDS route authorization", () => {
  it("rejects shared keys and forbids a valid branch key on another branch", () => {
    process.env.INTEGRATION_API_KEY = "shared-test-key";
    process.env.INTEGRATION_API_KEY_GARDEN = "garden-test-key";
    process.env.INTEGRATION_API_KEY_RATCHAYOTHIN = "ratcha-test-key";
    expect(authorizeBranchQueueKey("shared-test-key", "GARDEN")).toBe("unauthorized");
    expect(authorizeBranchQueueKey("garden-test-key", "GARDEN")).toBe("authorized");
    expect(authorizeBranchQueueKey("garden-test-key", "RATCHAYOTHIN")).toBe("forbidden");
  });

  it("applies staff, supervisor, BOM and owner queue permissions", () => {
    expect(canReadQueue("staff", 1, 1)).toBe(true);
    expect(canReadQueue("supervisor", 1, 2)).toBe(false);
    expect(canReadQueue("bom", null, 2)).toBe(true);
    expect(canReadQueue("owner", null, 2)).toBe(true);
    expect(canMutateQueue("owner", null, 2)).toBe(false);
    expect(canMutateQueue("bom", null, 2)).toBe(true);
    expect(canMutateQueue("staff", 1, 2)).toBe(false);
  });

  it("requires exact same origin for session-authenticated writes", () => {
    expect(hasSameOrigin(new Request("https://crm.example/api/queue/1", { headers: { origin: "https://crm.example" } }))).toBe(true);
    expect(hasSameOrigin(new Request("https://crm.example/api/queue/1", { headers: { origin: "https://evil.example" } }))).toBe(false);
    expect(hasSameOrigin(new Request("https://crm.example/api/queue/1"))).toBe(false);
  });
});
