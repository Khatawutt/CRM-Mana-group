import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { customers, lineLoginTransactions } from "@/db/schema";
import { createOpaqueValue, createPkcePair, encryptCodeVerifier, hmacHex, verifyMemberTicket } from "@/lib/member-auth";
import { getMemberId, setMemberSession } from "@/lib/member-session";
import { logAudit } from "@/lib/audit";

/** Start state-bound LINE Login OAuth with PKCE. `intent=link` also requires a recent phone OTP ticket. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? url.origin;
  const channelId = process.env.LINE_CHANNEL_ID;
  const channelSecret = process.env.LINE_CHANNEL_SECRET;
  if (!channelId || !channelSecret) return NextResponse.redirect(new URL("/member/login?error=line_not_configured", appUrl));

  const intent = url.searchParams.get("intent") === "link" ? "link" : "login";
  let customerId: number | null = null;
  if (intent === "link") {
    customerId = await getMemberId();
    const ticket = verifyMemberTicket((await cookies()).get("mana_link_otp")?.value ?? "", "link_line");
    if (!customerId || ticket?.customerId !== customerId) return NextResponse.redirect(new URL("/member/profile?error=verify_phone_first", appUrl));
  }

  const state = createOpaqueValue();
  const nonce = createOpaqueValue();
  const pkce = createPkcePair();
  const now = new Date();
  await db.insert(lineLoginTransactions).values({
    stateHmac: hmacHex(`line-state:v1:${state}`), nonceHmac: hmacHex(`line-nonce:v1:${nonce}`),
    codeVerifierCiphertext: encryptCodeVerifier(pkce.verifier), intent, customerId,
    expiresAt: new Date(now.getTime() + 5 * 60_000),
  });

  const params = new URLSearchParams({
    response_type: "code", client_id: channelId,
    redirect_uri: `${appUrl}/api/member/line/callback`, state,
    scope: "profile openid", nonce, code_challenge: pkce.challenge, code_challenge_method: "S256",
  });
  const response = NextResponse.redirect(`https://access.line.me/oauth2/v2.1/authorize?${params}`);
  response.cookies.set("mana_line_state", state, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/api/member/line/callback", maxAge: 300 });
  return response;
}

/** LIFF id_token sign-in. Callers must pass the nonce used when requesting the token. */
export async function POST(request: Request) {
  const channelId = process.env.LINE_CHANNEL_ID;
  if (!channelId) return NextResponse.json({ error: "LINE Login is not configured" }, { status: 503 });
  let body: { idToken?: string; nonce?: string };
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Invalid JSON" }, { status: 400 }); }
  if (!body.idToken || !body.nonce) return NextResponse.json({ error: "Missing token or nonce" }, { status: 400 });
  const verifyRes = await fetch("https://api.line.me/oauth2/v2.1/verify", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ id_token: body.idToken, client_id: channelId }), cache: "no-store",
  });
  if (!verifyRes.ok) return NextResponse.json({ error: "Invalid LINE token" }, { status: 401 });
  const claims = await verifyRes.json() as { sub?: string; aud?: string; exp?: number; nonce?: string };
  if (!claims.sub || claims.aud !== channelId || !claims.exp || claims.exp * 1000 <= Date.now() || claims.nonce !== body.nonce) {
    return NextResponse.json({ error: "Invalid LINE token" }, { status: 401 });
  }
  const [member] = await db.select({ id: customers.id }).from(customers).where(eq(customers.lineId, claims.sub));
  if (!member) return NextResponse.json({ linked: false, registerUrl: "/member/register" });
  await setMemberSession(member.id);
  await logAudit({ userId: null, action: "member.login", entity: "customer", entityId: member.id, details: { channel: "line-liff" } });
  return NextResponse.json({ linked: true, redirectUrl: "/member" });
}
