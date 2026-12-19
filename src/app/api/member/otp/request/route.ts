import { NextResponse } from "next/server";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { customers, memberAuthRateLimits, memberOtpChallenges } from "@/db/schema";
import { generateOtp, hmacHex, otpDigest, OTP_LIFETIME_MS, type MemberAuthPurpose } from "@/lib/member-auth";
import { getSmsProvider } from "@/lib/sms";
import { getMemberId } from "@/lib/member-session";
import { isValidThaiMobile, normalizePhone } from "@/lib/format";

const generic = { ok: true, message: "หากข้อมูลถูกต้อง ระบบจะส่งรหัสยืนยันให้" };
const PURPOSES = new Set<MemberAuthPurpose>(["login", "register", "link_line"]);

function windowStart(now: Date, ms: number) { return new Date(Math.floor(now.getTime() / ms) * ms); }

async function hitLimit(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], rawKey: string, action: string, started: Date, max: number) {
  const keyHmac = hmacHex(`limit:v1:${rawKey}`);
  const [row] = await tx.insert(memberAuthRateLimits).values({ keyHmac, action, windowStartedAt: started, count: 1 })
    .onConflictDoUpdate({
      target: [memberAuthRateLimits.keyHmac, memberAuthRateLimits.action, memberAuthRateLimits.windowStartedAt],
      set: { count: sql`${memberAuthRateLimits.count} + 1` },
    }).returning({ count: memberAuthRateLimits.count });
  return Number(row.count) <= max;
}

export async function POST(request: Request) {
  let body: { phone?: unknown; purpose?: unknown };
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Invalid request" }, { status: 400 }); }
  const phone = normalizePhone(typeof body.phone === "string" ? body.phone : "");
  const purpose = body.purpose === undefined ? "login" : body.purpose;
  if (!isValidThaiMobile(phone) || !PURPOSES.has(purpose as MemberAuthPurpose)) return NextResponse.json({ error: "Invalid request" }, { status: 400 });

  let customerId: number | null = null;
  if (purpose === "link_line") {
    const memberId = await getMemberId();
    if (!memberId) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    const [member] = await db.select({ id: customers.id, phone: customers.phone }).from(customers).where(eq(customers.id, memberId));
    if (!member || member.phone !== phone) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
    customerId = member.id;
  } else if (purpose === "login") {
    const [member] = await db.select({ id: customers.id }).from(customers).where(eq(customers.phone, phone));
    customerId = member?.id ?? null;
  }

  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? request.headers.get("x-real-ip") ?? "unknown";
  const now = new Date();
  const otp = process.env.NODE_ENV === "production" ? generateOtp() : (process.env.MEMBER_AUTH_DEV_OTP ?? "123456");
  const id = crypto.randomUUID();
  let allowed = false;
  try {
    allowed = await db.transaction(async (tx) => {
      const checks = [
        await hitLimit(tx, `phone:${phone}`, "otp_phone_15m", windowStart(now, 15 * 60_000), 3),
        await hitLimit(tx, `phone:${phone}`, "otp_phone_day", windowStart(now, 24 * 60 * 60_000), 10),
        await hitLimit(tx, `ip:${ip}`, "otp_ip_hour", windowStart(now, 60 * 60_000), 20),
      ];
      if (checks.some((ok) => !ok)) return false;
      await tx.update(memberOtpChallenges).set({ consumedAt: now })
        .where(and(eq(memberOtpChallenges.phone, phone), eq(memberOtpChallenges.purpose, purpose as MemberAuthPurpose), isNull(memberOtpChallenges.consumedAt)));
      await tx.insert(memberOtpChallenges).values({
        id, phone, customerId, purpose: purpose as MemberAuthPurpose,
        otpHmac: otpDigest(phone, purpose as MemberAuthPurpose, otp),
        expiresAt: new Date(now.getTime() + OTP_LIFETIME_MS),
      });
      return true;
    });
  } catch {
    return NextResponse.json({ error: "Verification is unavailable" }, { status: 503 });
  }
  if (!allowed) return NextResponse.json(generic, { status: 429 });

  if (process.env.NODE_ENV === "production") {
    const provider = getSmsProvider();
    if (!provider) {
      await db.update(memberOtpChallenges).set({ consumedAt: new Date() }).where(eq(memberOtpChallenges.id, id));
      return NextResponse.json({ error: "Verification is unavailable" }, { status: 503 });
    }
    try { await provider.send(phone, `รหัสยืนยัน MANA: ${otp} (หมดอายุใน 5 นาที)`); }
    catch {
      await db.update(memberOtpChallenges).set({ consumedAt: new Date() }).where(eq(memberOtpChallenges.id, id));
      return NextResponse.json({ error: "Verification is unavailable" }, { status: 503 });
    }
  }
  return NextResponse.json({ ...generic, challengeId: id, ...(process.env.NODE_ENV !== "production" ? { developmentOtp: otp } : {}) });
}
