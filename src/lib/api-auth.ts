import { createHmac, timingSafeEqual } from "node:crypto";

/** Constant-time API key check for Spec v1.0 `/api/v1/*` integrations. */
export function verifyApiKey(provided: string | null, expected = process.env.POS_API_KEY): boolean {
  if (!expected || !provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Constant-time LINE Messaging API webhook HMAC-SHA256 signature verification. */
export function verifyLineSignature(rawBody: string, signature: string | null, channelSecret = process.env.LINE_CHANNEL_SECRET): boolean {
  if (!channelSecret || !signature) return false;
  const digest = createHmac("sha256", channelSecret).update(rawBody).digest("base64");
  const a = Buffer.from(signature);
  const b = Buffer.from(digest);
  return a.length === b.length && timingSafeEqual(a, b);
}
