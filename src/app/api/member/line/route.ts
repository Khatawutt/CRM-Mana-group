import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { customers } from "@/db/schema";
import { setMemberSession } from "@/lib/member-session";
import { logAudit } from "@/lib/audit";

const LINE_STATE_COOKIE = "mana_line_state";

/** GET /api/member/line — Start LINE Login OAuth2 flow (requires LINE_CHANNEL_ID & LINE_CHANNEL_SECRET). */
export async function GET(request: Request) {
  const channelId = process.env.LINE_CHANNEL_ID;
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? new URL(request.url).origin;
  if (!channelId) {
    return NextResponse.redirect(new URL("/member/login?error=line_not_configured", appUrl));
  }

  const state = randomBytes(16).toString("hex");
  (await cookies()).set(LINE_STATE_COOKIE, state, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/api/member/line",
    maxAge: 300,
  });

  const redirectUri = `${appUrl}/api/member/line/callback`;
  const params = new URLSearchParams({
    response_type: "code",
    client_id: channelId,
    redirect_uri: redirectUri,
    state,
    scope: "profile openid",
  });
  return NextResponse.redirect(`https://access.line.me/oauth2/v2.1/authorize?${params}`);
}

/** POST /api/member/line — Verify LIFF idToken from LINE mini-app and sign the member in. */
export async function POST(request: Request) {
  const channelId = process.env.LINE_CHANNEL_ID;
  if (!channelId) {
    return NextResponse.json({ error: "LINE Login is not configured" }, { status: 503 });
  }

  let body: { idToken?: string };
  try {
    body = (await request.json()) as { idToken?: string };
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  if (!body.idToken) return NextResponse.json({ error: "Missing idToken" }, { status: 400 });

  const verifyRes = await fetch("https://api.line.me/oauth2/v2.1/verify", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ id_token: body.idToken, client_id: channelId }),
  });
  if (!verifyRes.ok) {
    return NextResponse.json({ error: "Invalid LINE token" }, { status: 401 });
  }
  const profile = (await verifyRes.json()) as { sub?: string; name?: string };
  if (!profile.sub) return NextResponse.json({ error: "LINE user ID missing" }, { status: 401 });

  const [member] = await db.select({ id: customers.id }).from(customers).where(eq(customers.lineId, profile.sub));
  if (!member) {
    return NextResponse.json({
      linked: false,
      registerUrl: `/member/register?lineId=${encodeURIComponent(profile.sub)}`,
    });
  }

  await setMemberSession(member.id);
  await logAudit({ userId: null, action: "member.login", entity: "customer", entityId: member.id, details: { channel: "line-liff" } });
  return NextResponse.json({ linked: true, redirectUrl: "/member" });
}
