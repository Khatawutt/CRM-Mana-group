"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { automationLogs, automationRules, branches, customers, customerConsents, FEEDBACK_CATEGORIES, feedback, memberships, membershipTiers } from "@/db/schema";
import { logAudit } from "@/lib/audit";
import { findByPhone } from "@/lib/customers";
import { customerCode, isValidThaiMobile, normalizePhone } from "@/lib/format";
import { clearMemberSession, DEV_OTP, requireMember, setMemberSession } from "@/lib/member-session";
import { isProductionMode } from "@/lib/app-mode";

export type MemberState = { error?: string; ok?: string; step?: "otp"; phone?: string; values?: Record<string, string> } | null;

const blank = (v: FormDataEntryValue | null) => {
  const s = typeof v === "string" ? v.trim() : "";
  return s === "" ? null : s;
};

/** Step 1: phone → (mock) OTP sent. Step 2: verify OTP → session. */
export async function memberLoginAction(_prev: MemberState, fd: FormData): Promise<MemberState> {
  const phone = normalizePhone(String(fd.get("phone") ?? ""));
  if (!isValidThaiMobile(phone)) return { error: "กรุณากรอกเบอร์โทรศัพท์ให้ถูกต้อง" };
  const otp = blank(fd.get("otp"));
  if (!isProductionMode) {
    if (!otp) return { step: "otp", phone }; // Development: no SMS is sent
    if (otp !== DEV_OTP) return { step: "otp", phone, error: "รหัส OTP ไม่ถูกต้อง" };
  }

  const member = await findByPhone(phone);
  if (!member) redirect(`/member/register?phone=${encodeURIComponent(phone)}`);
  await setMemberSession(member.id);
  await logAudit({ userId: null, action: "member.login", entity: "customer", entityId: member.id, details: { channel: "member-app" } });
  redirect("/member");
}

export async function memberLogoutAction() {
  await clearMemberSession();
  redirect("/member/login");
}

const registerSchema = z.object({
  firstName: z.string().min(1, "กรุณากรอกชื่อ").max(80),
  lastName: z.string().max(80).nullable(),
  nickname: z.string().max(40).nullable(),
  phone: z.string().refine(isValidThaiMobile, "เบอร์โทรไม่ถูกต้อง"),
  birthday: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  preferredBranchId: z.coerce.number().int().positive(),
  dietaryInfo: z.string().max(200).nullable(),
  lineId: z.string().max(80).nullable().optional(),
});

export async function memberRegisterAction(_prev: MemberState, fd: FormData): Promise<MemberState> {
  const values = Object.fromEntries([...fd.entries()].filter(([k, v]) => typeof v === "string" && !k.startsWith("$"))) as Record<string, string>;
  const parsed = registerSchema.safeParse({
    firstName: blank(fd.get("firstName")) ?? "",
    lastName: blank(fd.get("lastName")),
    nickname: blank(fd.get("nickname")),
    phone: normalizePhone(String(fd.get("phone") ?? "")),
    birthday: blank(fd.get("birthday")),
    preferredBranchId: fd.get("preferredBranchId"),
    dietaryInfo: blank(fd.get("dietaryInfo")),
    lineId: blank(fd.get("lineId")),
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message, values };
  if (fd.get("privacyAck") !== "on") return { error: "กรุณายอมรับนโยบายความเป็นส่วนตัวก่อนสมัคร", values };
  if (!isProductionMode && fd.get("otp") !== DEV_OTP) return { error: "รหัส OTP ไม่ถูกต้อง", values };

  const [branch] = await db.select().from(branches).where(eq(branches.id, parsed.data.preferredBranchId));
  if (!branch) return { error: "กรุณาเลือกสาขา", values };
  if (await findByPhone(parsed.data.phone))
    return { error: "เบอร์นี้เป็นสมาชิกอยู่แล้ว กรุณาเข้าสู่ระบบ", values };

  const marketing = fd.get("marketingConsent") === "on";
  const id = await db.transaction(async (tx) => {
    const [c] = await tx
      .insert(customers)
      .values({ ...parsed.data, lineId: parsed.data.lineId ?? null, code: `TMP-${Date.now()}`, source: parsed.data.lineId ? "LINE" : "member-app", registeredBranchId: branch.id })
      .returning({ id: customers.id });
    await tx.update(customers).set({ code: customerCode(c.id) }).where(eq(customers.id, c.id));
    const [entry] = await tx.select().from(membershipTiers).orderBy(membershipTiers.rank).limit(1);
    await tx.insert(memberships).values({ customerId: c.id, tierId: entry.id });
    await tx.insert(customerConsents).values([
      { customerId: c.id, type: "privacy_notice", granted: true, channel: "member-app" },
      { customerId: c.id, type: "marketing", granted: marketing, channel: "member-app" },
    ]);
    return c.id;
  });

  await logAudit({ userId: null, action: "member.self_register", entity: "customer", entityId: id, branchId: branch.id, details: { marketingConsent: marketing } });
  await setMemberSession(id);
  redirect("/member?welcome=1");
}

const profileSchema = z.object({
  nickname: z.string().max(40).nullable(),
  birthday: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  lineId: z.string().max(60).nullable(),
  email: z.string().email("อีเมลไม่ถูกต้อง").nullable(),
  favoriteMenu: z.string().max(120).nullable(),
  dietaryInfo: z.string().max(200).nullable(),
  preferredBranchId: z.coerce.number().int().positive(),
});

export async function memberProfileAction(_prev: MemberState, fd: FormData): Promise<MemberState> {
  const me = await requireMember();
  const parsed = profileSchema.safeParse({
    nickname: blank(fd.get("nickname")),
    birthday: blank(fd.get("birthday")),
    lineId: blank(fd.get("lineId")),
    email: blank(fd.get("email")),
    favoriteMenu: blank(fd.get("favoriteMenu")),
    dietaryInfo: blank(fd.get("dietaryInfo")),
    preferredBranchId: fd.get("preferredBranchId"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  // Birthday can be set once by the member; later changes go through staff (birthday privilege abuse).
  const data = { ...parsed.data, birthday: me.birthday ?? parsed.data.birthday, updatedAt: new Date() };
  await db.update(customers).set(data).where(eq(customers.id, me.id));
  await logAudit({ userId: null, action: "member.profile_update", entity: "customer", entityId: me.id, details: { channel: "member-app" } });
  revalidatePath("/member", "layout");
  return { ok: "บันทึกข้อมูลแล้ว" };
}

export async function memberConsentAction(fd: FormData) {
  const me = await requireMember();
  const granted = fd.get("granted") === "true";
  await db.insert(customerConsents).values({ customerId: me.id, type: "marketing", granted, channel: "member-app" });
  await logAudit({ userId: null, action: granted ? "consent.grant" : "consent.withdraw", entity: "customer", entityId: me.id, details: { type: "marketing", channel: "member-app" } });
  revalidatePath("/member/profile");
}

const memberFeedbackSchema = z.object({
  branchId: z.coerce.number().int().positive(),
  rating: z.coerce.number().int().min(1).max(5),
  category: z.enum(FEEDBACK_CATEGORIES),
  comment: z.string().trim().max(500).nullable(),
});

export async function memberFeedbackAction(_prev: MemberState, fd: FormData): Promise<MemberState> {
  const me = await requireMember();
  const parsed = memberFeedbackSchema.safeParse({
    branchId: fd.get("branchId"),
    rating: fd.get("rating"),
    category: fd.get("category") || "service",
    comment: blank(fd.get("comment")),
  });
  if (!parsed.success) return { error: "กรุณาเลือกสาขาและให้คะแนน 1–5 ดาว" };

  const [created] = await db
    .insert(feedback)
    .values({
      customerId: me.id,
      branchId: parsed.data.branchId,
      rating: parsed.data.rating,
      category: parsed.data.category,
      comment: parsed.data.comment,
    })
    .returning({ id: feedback.id });

  // Mock automation trigger for Low Rating (≤ 3 stars) if enabled.
  if (parsed.data.rating <= 3) {
    const [rule] = await db.select().from(automationRules).where(eq(automationRules.key, "low_rating"));
    if (rule?.enabled) {
      await db.insert(automationLogs).values({
        ruleKey: "low_rating",
        customerId: me.id,
        channel: "mock-ops-alert",
        messagePreview: `[MOCK] แจ้ง BOM: สมาชิก ${me.code} ให้คะแนน ${parsed.data.rating}/5 (${parsed.data.comment ?? "ไม่ระบุข้อความ"})`,
      });
    }
  }

  await logAudit({
    userId: null,
    action: "member.feedback",
    entity: "feedback",
    entityId: created.id,
    branchId: parsed.data.branchId,
    details: { rating: parsed.data.rating, category: parsed.data.category },
  });
  revalidatePath("/feedback");
  revalidatePath("/automation");
  return { ok: "ขอบคุณสำหรับความคิดเห็นครับ ทีม MANA ได้รับข้อมูลเรียบร้อยแล้ว" };
}
