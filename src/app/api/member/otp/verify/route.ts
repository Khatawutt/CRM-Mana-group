import { NextResponse } from "next/server";
import { and, eq, gt, isNull, lt, sql } from "drizzle-orm";
import { db } from "@/db";
import { memberOtpChallenges } from "@/db/schema";
import { checkOtpChallenge, signMemberTicket, type MemberAuthPurpose } from "@/lib/member-auth";
import { getMemberId, setMemberSession } from "@/lib/member-session";
import { cookies } from "next/headers";
import { logAudit } from "@/lib/audit";

export async function POST(request: Request) {
  let body: { challengeId?: unknown; otp?: unknown };
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Invalid request" }, { status: 400 }); }
  if (typeof body.challengeId !== "string" || !/^[0-9a-f-]{36}$/i.test(body.challengeId) || typeof body.otp !== "string" || !/^\d{6}$/.test(body.otp)) {
    return NextResponse.json({ error: "Invalid code" }, { status: 400 });
  }
  const [challenge] = await db.select().from(memberOtpChallenges)
    .where(and(eq(memberOtpChallenges.id, body.challengeId), isNull(memberOtpChallenges.consumedAt))).limit(1);
  if (!challenge) return NextResponse.json({ error: "Invalid or expired code" }, { status: 400 });

  const result = checkOtpChallenge({
    otp: body.otp, phone: challenge.phone, purpose: challenge.purpose as MemberAuthPurpose,
    expected: challenge.otpHmac, attemptCount: challenge.attemptCount, expiresAt: challenge.expiresAt,
  });
  if (result === "invalid") {
    await db.update(memberOtpChallenges).set({ attemptCount: sql`${memberOtpChallenges.attemptCount} + 1` })
      .where(and(eq(memberOtpChallenges.id, challenge.id), isNull(memberOtpChallenges.consumedAt), lt(memberOtpChallenges.attemptCount, 5), gt(memberOtpChallenges.expiresAt, new Date())));
    return NextResponse.json({ error: "Invalid or expired code" }, { status: 400 });
  }
  if (result !== "valid") {
    return NextResponse.json({ error: "Invalid or expired code" }, { status: 400 });
  }

  const now = new Date();
  const [consumed] = await db.update(memberOtpChallenges).set({ consumedAt: now, attemptCount: sql`${memberOtpChallenges.attemptCount} + 1` })
    .where(and(eq(memberOtpChallenges.id, challenge.id), isNull(memberOtpChallenges.consumedAt), lt(memberOtpChallenges.attemptCount, 5), gt(memberOtpChallenges.expiresAt, now)))
    .returning({ id: memberOtpChallenges.id });
  if (!consumed) return NextResponse.json({ error: "Invalid or expired code" }, { status: 400 });

  const purpose = challenge.purpose as MemberAuthPurpose;
  if (purpose === "login") {
    if (challenge.customerId) {
      await setMemberSession(challenge.customerId);
      await logAudit({ userId: null, action: "member.login", entity: "customer", entityId: challenge.customerId, details: { channel: "phone-otp" } });
      return NextResponse.json({ ok: true, redirectUrl: "/member" });
    }
    const ticket = signMemberTicket({ purpose: "register", phone: challenge.phone, exp: Date.now() + 10 * 60_000 });
    (await cookies()).set("mana_registration_ticket", ticket, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/member/register", maxAge: 600 });
    return NextResponse.json({ ok: true, registrationRequired: true, redirectUrl: "/member/register" });
  }

  const memberId = await getMemberId();
  if (purpose === "link_line" && (!memberId || memberId !== challenge.customerId)) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }
  const ticket = signMemberTicket({ purpose, phone: challenge.phone, ...(challenge.customerId ? { customerId: challenge.customerId } : {}), exp: Date.now() + 10 * 60_000 });
  if (purpose === "link_line") (await cookies()).set("mana_link_otp", ticket, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/api/member/line", maxAge: 600 });
  if (purpose === "register") (await cookies()).set("mana_registration_ticket", ticket, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/member/register", maxAge: 600 });
  return NextResponse.json({ ok: true });
}
