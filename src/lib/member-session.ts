import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { customers } from "@/db/schema";

// Customer (member) session — separate from the staff Auth.js session.
// Development: phone + mock OTP. Production plan: LINE Login / LIFF (Phase 3).
const COOKIE = "mana_member";
const MAX_AGE = 60 * 60 * 24 * 30;

export const DEV_OTP = "123456";

function secret() {
  const s = process.env.AUTH_SECRET;
  if (!s) throw new Error("AUTH_SECRET is not set");
  return s;
}

const sign = (payload: string) => createHmac("sha256", secret()).update(payload).digest("base64url");

export async function setMemberSession(customerId: number) {
  const payload = `${customerId}.${Date.now() + MAX_AGE * 1000}`;
  (await cookies()).set(COOKIE, `${payload}.${sign(payload)}`, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/member",
    maxAge: MAX_AGE,
  });
}

export async function clearMemberSession() {
  (await cookies()).delete({ name: COOKIE, path: "/member" });
}

export async function getMemberId(): Promise<number | null> {
  const raw = (await cookies()).get(COOKIE)?.value;
  if (!raw) return null;
  const [id, exp, sig] = raw.split(".");
  if (!id || !exp || !sig) return null;
  const expected = Buffer.from(sign(`${id}.${exp}`));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  if (Number(exp) < Date.now()) return null;
  return Number(id);
}

/** Signed-in member, or null when there is no valid cookie or the member no longer exists (e.g. after a DB reset). */
export async function getMember() {
  const id = await getMemberId();
  if (!id) return null;
  const [c] = await db.select().from(customers).where(eq(customers.id, id));
  return c ?? null;
}

export async function requireMember() {
  const c = await getMember();
  if (!c) redirect("/member/login");
  return c;
}
