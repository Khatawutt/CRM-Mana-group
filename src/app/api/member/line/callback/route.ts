import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { and, eq, gt, isNull } from "drizzle-orm";
import { db } from "@/db";
import { customers, lineLoginTransactions } from "@/db/schema";
import { decryptCodeVerifier, hmacHex, hmacMatches } from "@/lib/member-auth";
import { getMemberId, setMemberSession } from "@/lib/member-session";
import { logAudit } from "@/lib/audit";

function fail(appUrl: string, code: string) { return NextResponse.redirect(new URL(`/member/login?error=${code}`, appUrl)); }

/** Complete LINE OAuth, validating the one-use state, PKCE verifier and ID-token nonce. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? url.origin;
  const channelId = process.env.LINE_CHANNEL_ID;
  const channelSecret = process.env.LINE_CHANNEL_SECRET;
  if (!channelId || !channelSecret) return fail(appUrl, "line_not_configured");
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const cookieStore = await cookies();
  const cookieState = cookieStore.get("mana_line_state")?.value;
  cookieStore.delete({ name: "mana_line_state", path: "/api/member/line/callback" });
  if (!code || !state || !cookieState || !hmacMatches(`line-state:v1:${state}`, hmacHex(`line-state:v1:${cookieState}`))) return fail(appUrl, "line_state_invalid");

  const stateHmac = hmacHex(`line-state:v1:${state}`);
  const now = new Date();
  const [txn] = await db.select().from(lineLoginTransactions)
    .where(and(eq(lineLoginTransactions.stateHmac, stateHmac), isNull(lineLoginTransactions.consumedAt), gt(lineLoginTransactions.expiresAt, now))).limit(1);
  if (!txn) return fail(appUrl, "line_state_invalid");
  const [consumed] = await db.update(lineLoginTransactions).set({ consumedAt: now })
    .where(and(eq(lineLoginTransactions.id, txn.id), isNull(lineLoginTransactions.consumedAt), gt(lineLoginTransactions.expiresAt, now)))
    .returning({ id: lineLoginTransactions.id });
  if (!consumed) return fail(appUrl, "line_state_invalid");

  const tokenRes = await fetch("https://api.line.me/oauth2/v2.1/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code", code,
      redirect_uri: `${appUrl}/api/member/line/callback`, client_id: channelId,
      client_secret: channelSecret, code_verifier: decryptCodeVerifier(txn.codeVerifierCiphertext),
    }), cache: "no-store",
  });
  if (!tokenRes.ok) return fail(appUrl, "line_token_failed");
  const tokens = await tokenRes.json() as { id_token?: string };
  if (!tokens.id_token) return fail(appUrl, "line_token_failed");

  const verifyRes = await fetch("https://api.line.me/oauth2/v2.1/verify", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ id_token: tokens.id_token, client_id: channelId }), cache: "no-store",
  });
  if (!verifyRes.ok) return fail(appUrl, "line_token_failed");
  const claims = await verifyRes.json() as { sub?: string; aud?: string; exp?: number; nonce?: string };
  if (!claims.sub || claims.aud !== channelId || !claims.exp || claims.exp * 1000 <= Date.now() || !claims.nonce || !hmacMatches(`line-nonce:v1:${claims.nonce}`, txn.nonceHmac)) {
    return fail(appUrl, "line_token_failed");
  }

  if (txn.intent === "link") {
    const customerId = await getMemberId();
    const ticket = cookieStore.get("mana_link_otp")?.value;
    if (!customerId || customerId !== txn.customerId || !ticket) return NextResponse.redirect(new URL("/member/profile?error=verify_phone_first", appUrl));
    const { verifyMemberTicket } = await import("@/lib/member-auth");
    const authorization = verifyMemberTicket(ticket, "link_line");
    if (authorization?.customerId !== customerId) return NextResponse.redirect(new URL("/member/profile?error=verify_phone_first", appUrl));
    const [existing] = await db.select({ id: customers.id }).from(customers).where(eq(customers.lineId, claims.sub));
    if (existing && existing.id !== customerId) return NextResponse.redirect(new URL("/member/profile?error=line_already_linked", appUrl));
    await db.update(customers).set({ lineId: claims.sub, updatedAt: new Date() }).where(eq(customers.id, customerId));
    cookieStore.delete({ name: "mana_link_otp", path: "/api/member/line" });
    await logAudit({ userId: null, action: "member.line_link", entity: "customer", entityId: customerId, details: { channel: "line-oauth" } });
    return NextResponse.redirect(new URL("/member/profile?line=linked", appUrl));
  }

  const [member] = await db.select({ id: customers.id }).from(customers).where(eq(customers.lineId, claims.sub));
  if (!member) return NextResponse.redirect(new URL("/member/login?error=line_not_linked", appUrl));
  await setMemberSession(member.id);
  await logAudit({ userId: null, action: "member.login", entity: "customer", entityId: member.id, details: { channel: "line-oauth" } });
  return NextResponse.redirect(new URL("/member", appUrl));
}
