import { createHmac, timingSafeEqual } from "node:crypto";

const TTL_MS = 15 * 60 * 1000; // 15 minutes

function resolveSecret(override?: string): string | null {
  const secret = override ?? process.env.KDS_CSRF_SECRET ?? process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET;
  return secret && secret.length >= 16 ? secret : null;
}

function sign(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

export function issueCsrfToken(userId: number, now = Date.now(), secretOverride?: string): { token: string; expiresAt: string } {
  const secret = resolveSecret(secretOverride);
  if (!secret) throw new Error("CSRF secret is not configured");
  const expiresMs = now + TTL_MS;
  const payload = `${userId}.${expiresMs}`;
  const sig = sign(payload, secret);
  return { token: `${payload}.${sig}`, expiresAt: new Date(expiresMs).toISOString() };
}

export function verifyCsrfToken(token: string | null, userId: number, now = Date.now(), secretOverride?: string): boolean {
  if (!token || !Number.isSafeInteger(userId) || userId < 1) return false;
  const secret = resolveSecret(secretOverride);
  if (!secret) return false;
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const [tokenUserId, expiresRaw, sig] = parts;
  if (tokenUserId !== String(userId)) return false;
  if (!/^\d+$/.test(expiresRaw)) return false;
  const expiresMs = Number(expiresRaw);
  if (!Number.isSafeInteger(expiresMs) || now > expiresMs) return false;

  const expected = sign(`${tokenUserId}.${expiresRaw}`, secret);
  const a = Buffer.from(sig, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}
