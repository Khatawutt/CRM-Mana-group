import { describe, expect, it } from "vitest";
import {
  checkOtpChallenge,
  createPkcePair,
  decryptCodeVerifier,
  encryptCodeVerifier,
  hmacHex,
  hmacMatches,
  otpDigest,
} from "./member-auth";
import { hasVerifiedLineLink } from "./line";

describe("member auth primitives", () => {
  it("HMACs OTPs with phone and purpose binding", () => {
    const expected = otpDigest("0812345678", "login", "123456", "test-secret");
    expect(checkOtpChallenge({ otp: "123456", phone: "0812345678", purpose: "login", expected, attemptCount: 0, expiresAt: new Date(Date.now() + 1000), key: "test-secret" })).toBe("valid");
    expect(checkOtpChallenge({ otp: "123456", phone: "0812345678", purpose: "register", expected, attemptCount: 0, expiresAt: new Date(Date.now() + 1000), key: "test-secret" })).toBe("invalid");
  });

  it("enforces OTP expiry and the five-attempt cap", () => {
    const expected = otpDigest("0812345678", "login", "123456", "test-secret");
    expect(checkOtpChallenge({ otp: "123456", phone: "0812345678", purpose: "login", expected, attemptCount: 5, expiresAt: new Date(Date.now() + 1000), key: "test-secret" })).toBe("attempt_limit");
    expect(checkOtpChallenge({ otp: "123456", phone: "0812345678", purpose: "login", expected, attemptCount: 0, expiresAt: new Date(Date.now() - 1), key: "test-secret" })).toBe("expired");
  });

  it("creates S256 PKCE values and authenticated verifier encryption", () => {
    const { verifier, challenge } = createPkcePair();
    expect(challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(verifier).not.toBe(challenge);
    const key = Buffer.alloc(32, 9);
    const encrypted = encryptCodeVerifier(verifier, key);
    expect(decryptCodeVerifier(encrypted, key)).toBe(verifier);
    expect(() => decryptCodeVerifier(encrypted, Buffer.alloc(32, 8))).toThrow();
  });

  it("uses constant-comparison HMAC checks for one-use state and nonce values", () => {
    const digest = hmacHex("state-or-nonce", "test-secret");
    expect(hmacMatches("state-or-nonce", digest, "test-secret")).toBe(true);
    expect(hmacMatches("attacker-value", digest, "test-secret")).toBe(false);
  });

  it("permits LINE member summaries only for the already verified linked identity", () => {
    expect(hasVerifiedLineLink("U123", "U123")).toBe(true);
    expect(hasVerifiedLineLink(null, "U123")).toBe(false);
    expect(hasVerifiedLineLink("U123", "U999")).toBe(false);
  });
});
