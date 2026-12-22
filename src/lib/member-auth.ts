import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from "node:crypto";

export type MemberAuthPurpose = "login" | "register" | "link_line";
export type LineIntent = "login" | "link";
const OTP_TTL_MS = 5 * 60_000;
const OTP_MAX_ATTEMPTS = 5;

function pepper() {
  const value = process.env.MEMBER_OTP_PEPPER;
  if (!value && process.env.NODE_ENV === "production") throw new Error("Member auth is not configured");
  return value ?? "local-development-member-otp-pepper";
}

function encryptionKey() {
  const raw = process.env.LINE_OAUTH_TXN_ENCRYPTION_KEY;
  const key = raw ? Buffer.from(raw, "base64url") : Buffer.alloc(0);
  if (key.length !== 32) throw new Error("LINE OAuth transaction encryption is not configured");
  return key;
}

export function generateOtp() {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

export function hmacHex(value: string, key = pepper()) {
  return createHmac("sha256", key).update(value).digest("hex");
}

export function otpDigest(phone: string, purpose: MemberAuthPurpose, otp: string, key = pepper()) {
  return hmacHex(`otp:v1:${purpose}:${phone}:${otp}`, key);
}

export function verifyOtpDigest(input: { phone: string; purpose: MemberAuthPurpose; otp: string; expected: string; key?: string }) {
  const actual = Buffer.from(otpDigest(input.phone, input.purpose, input.otp, input.key));
  const expected = Buffer.from(input.expected);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function checkOtpChallenge(input: {
  otp: string; phone: string; purpose: MemberAuthPurpose; expected: string;
  attemptCount: number; expiresAt: Date; now?: number; key?: string;
}) {
  if (input.attemptCount >= OTP_MAX_ATTEMPTS) return "attempt_limit" as const;
  if (input.expiresAt.getTime() <= (input.now ?? Date.now())) return "expired" as const;
  return verifyOtpDigest(input) ? "valid" as const : "invalid" as const;
}

export const OTP_MAX_TRIES = OTP_MAX_ATTEMPTS;
export const OTP_LIFETIME_MS = OTP_TTL_MS;

export function createPkcePair() {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

export function createOpaqueValue() {
  return randomBytes(32).toString("base64url");
}

export function encryptCodeVerifier(verifier: string, key = encryptionKey()) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(verifier, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), ciphertext].map((x) => x.toString("base64url")).join(".");
}

export function decryptCodeVerifier(value: string, key = encryptionKey()) {
  const [ivPart, tagPart, dataPart] = value.split(".");
  if (!ivPart || !tagPart || !dataPart) throw new Error("Invalid encrypted LINE verifier");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivPart, "base64url"));
  decipher.setAuthTag(Buffer.from(tagPart, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(dataPart, "base64url")), decipher.final()]).toString("utf8");
}

export function signMemberTicket(payload: { purpose: MemberAuthPurpose; phone: string; customerId?: number; exp: number }, key = pepper()) {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${hmacHex(`ticket:v1:${body}`, key)}`;
}

export function verifyMemberTicket(token: string, purpose: MemberAuthPurpose, key?: string) {
  if (typeof token !== "string" || token.length === 0) return null;
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const [body, signature] = parts;
  let verificationKey = key;
  if (verificationKey === undefined) {
    try { verificationKey = pepper(); }
    catch { return null; }
  }
  const expected = Buffer.from(hmacHex(`ticket:v1:${body}`, verificationKey));
  const got = Buffer.from(signature);
  if (expected.length !== got.length || !timingSafeEqual(expected, got)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as {
      purpose: MemberAuthPurpose; phone: string; customerId?: number; exp: number;
    };
    if (payload.purpose !== purpose || !/^0[689]\d{8}$/.test(payload.phone) || payload.exp <= Date.now()) return null;
    if (payload.customerId !== undefined && !Number.isSafeInteger(payload.customerId)) return null;
    return payload;
  } catch { return null; }
}

export function hmacMatches(value: string, expected: string, key = pepper()) {
  const a = Buffer.from(hmacHex(value, key));
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
