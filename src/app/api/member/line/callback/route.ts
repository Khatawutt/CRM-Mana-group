import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { customers } from "@/db/schema";
import { setMemberSession } from "@/lib/member-session";
import { logAudit } from "@/lib/audit";

const LINE_STATE_COOKIE = "mana_line_state";

/** GET /api/member/line/callback — Complete LINE Login OAuth2 callback. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? url.origin;
  const channelId = process.env.LINE_CHANNEL_ID;
  const channelSecret = process.env.LINE_CHANNEL_SECRET;
  if (!channelId || !channelSecret) {
    return NextResponse.redirect(new URL("/member/login?error=line_not_configured", appUrl));
  }

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const cookieStore = await cookies();
  const savedState = cookieStore.get(LINE_STATE_COOKIE)?.value;
  cookieStore.delete({ name: LINE_STATE_COOKIE, path: "/api/member/line" });

  if (!code || !state || !savedState || state !== savedState) {
    return NextResponse.redirect(new URL("/member/login?error=line_state_invalid", appUrl));
  }

  const tokenRes = await fetch("https://api.line.me/oauth2/v2.1/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: `${appUrl}/api/member/line/callback`,
      client_id: channelId,
      client_secret: channelSecret,
    }),
  });
  if (!tokenRes.ok) {
    return NextResponse.redirect(new URL("/member/login?error=line_token_failed", appUrl));
  }
  const tokens = (await tokenRes.json()) as { access_token?: string };
  if (!tokens.access_token) {
    return NextResponse.redirect(new URL("/member/login?error=line_token_failed", appUrl));
  }

  const profileRes = await fetch("https://api.line.me/v2/profile", {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
  });
  if (!profileRes.ok) {
    return NextResponse.redirect(new URL("/member/login?error=line_profile_failed", appUrl));
  }
  const profile = (await profileRes.json()) as { userId?: string; displayName?: string };
  if (!profile.userId) {
    return NextResponse.redirect(new URL("/member/login?error=line_profile_failed", appUrl));
  }

  const [member] = await db.select({ id: customers.id }).from(customers).where(eq(customers.lineId, profile.userId));
  if (!member) {
    return NextResponse.redirect(
      new URL(`/member/register?lineId=${encodeURIComponent(profile.userId)}`, appUrl),
    );
  }

  await setMemberSession(member.id);
  await logAudit({ userId: null, action: "member.login", entity: "customer", entityId: member.id, details: { channel: "line-oauth" } });
  return NextResponse.redirect(new URL("/member", appUrl));
}
