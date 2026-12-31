"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { eq, sql, and, gte } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  branches,
  customers,
  customerConsents,
  customerNotes,
  customerTags,
  memberships,
  membershipTiers,
  pointAdjustmentRequests,
  pointsLedger,
  transactions,
} from "@/db/schema";
import { requirePermission, ForbiddenError, type CurrentUser } from "@/lib/session";
import { logAudit } from "@/lib/audit";
import { customerCode, isValidThaiMobile, normalizePhone, toSatang } from "@/lib/format";
import { pickTier, pointsForBill, TIER_WINDOW_DAYS } from "@/lib/membership";
import { findByPhone } from "@/lib/customers";
import { ensureLaunchPointsReset } from "@/lib/points-reset";
import { exactMoneySatang, issueYearEndCouponForBill } from "@/lib/year-end-coupon";

export type FormState = {
  error?: string;
  ok?: string;
  fieldErrors?: Record<string, string>;
  duplicateId?: number;
  values?: Record<string, string>; // echoed back so the form keeps what was typed
} | null;

const echo = (fd: FormData) =>
  Object.fromEntries([...fd.entries()].filter(([k, v]) => typeof v === "string" && !k.startsWith("$")) as [string, string][]);

const blank = (v: FormDataEntryValue | null) => {
  const s = typeof v === "string" ? v.trim() : "";
  return s === "" ? null : s;
};

const isUniqueViolation = (e: unknown) => {
  const err = e as { code?: string; cause?: { code?: string } };
  return err?.code === "23505" || err?.cause?.code === "23505";
};

const customerSchema = z.object({
  firstName: z.string().min(1, "กรุณากรอกชื่อ").max(80),
  lastName: z.string().max(80).nullable(),
  nickname: z.string().max(40).nullable(),
  phone: z.string().refine(isValidThaiMobile, "เบอร์โทรไม่ถูกต้อง (ตัวเลข 9–10 หลัก ขึ้นต้นด้วย 0)"),
  email: z.string().email("อีเมลไม่ถูกต้อง").nullable(),
  birthday: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  preferredBranchId: z.coerce.number().int().positive().nullable(),
  favoriteMenu: z.string().max(120).nullable(),
  dietaryInfo: z.string().max(200).nullable(),
  isCorporate: z.boolean(),
  companyName: z.string().max(120).nullable(),
  source: z.string().max(40).nullable(),
});

function readCustomerForm(fd: FormData) {
  return customerSchema.safeParse({
    firstName: blank(fd.get("firstName")) ?? "",
    lastName: blank(fd.get("lastName")),
    nickname: blank(fd.get("nickname")),
    phone: normalizePhone(String(fd.get("phone") ?? "")),
    email: blank(fd.get("email")),
    birthday: blank(fd.get("birthday")),
    preferredBranchId: blank(fd.get("preferredBranchId")),
    favoriteMenu: blank(fd.get("favoriteMenu")),
    dietaryInfo: blank(fd.get("dietaryInfo")),
    isCorporate: fd.get("isCorporate") === "on",
    companyName: blank(fd.get("companyName")),
    source: blank(fd.get("source")),
  });
}

const fieldErrors = (issues: z.ZodIssue[]) =>
  Object.fromEntries(issues.map((i) => [String(i.path[0]), i.message]));

export async function createCustomerAction(_prev: FormState, fd: FormData): Promise<FormState> {
  let user: CurrentUser;
  try {
    user = await requirePermission("customer.create");
  } catch (e) {
    return { error: (e as Error).message };
  }
  const parsed = readCustomerForm(fd);
  if (!parsed.success) return { error: "กรุณาตรวจสอบข้อมูล", fieldErrors: fieldErrors(parsed.error.issues), values: echo(fd) };
  if (fd.get("privacyAck") !== "on")
    return { error: "ต้องแจ้ง Privacy Notice ให้ลูกค้ารับทราบก่อนสมัคร", fieldErrors: { privacyAck: "จำเป็น" }, values: echo(fd) };

  const dup = await findByPhone(parsed.data.phone);
  if (dup) return { error: `เบอร์นี้เป็นสมาชิกอยู่แล้ว: ${dup.code} ${dup.firstName}`, duplicateId: dup.id, values: echo(fd) };

  const registeredBranchId = user.branchId ?? parsed.data.preferredBranchId;
  const marketing = fd.get("marketingConsent") === "on";

  let newId: number;
  try {
    newId = await db.transaction(async (tx) => {
      const [c] = await tx
        .insert(customers)
        .values({ ...parsed.data, code: `TMP-${Date.now()}`, registeredBranchId, createdById: user.id })
        .returning({ id: customers.id });
      await tx.update(customers).set({ code: customerCode(c.id) }).where(eq(customers.id, c.id));
      const [entry] = await tx.select().from(membershipTiers).orderBy(membershipTiers.rank).limit(1);
      await tx.insert(memberships).values({ customerId: c.id, tierId: entry.id });
      await tx.insert(customerConsents).values([
        { customerId: c.id, type: "privacy_notice", granted: true, channel: "counter", recordedById: user.id },
        { customerId: c.id, type: "marketing", granted: marketing, channel: "counter", recordedById: user.id },
      ]);
      return c.id;
    });
  } catch (e) {
    if (isUniqueViolation(e)) return { error: "เบอร์นี้เป็นสมาชิกอยู่แล้ว", values: echo(fd) };
    throw e;
  }

  await logAudit({
    userId: user.id, action: "customer.create", entity: "customer", entityId: newId,
    branchId: registeredBranchId, details: { marketingConsent: marketing },
  });
  revalidatePath("/customers");
  redirect(`/customers/${newId}?created=1`);
}

export async function updateCustomerAction(_prev: FormState, fd: FormData): Promise<FormState> {
  let user: CurrentUser;
  try {
    user = await requirePermission("customer.edit");
  } catch (e) {
    return { error: (e as Error).message };
  }
  const id = Number(fd.get("id"));
  const parsed = readCustomerForm(fd);
  if (!id) return { error: "ไม่พบลูกค้า" };
  if (!parsed.success) return { error: "กรุณาตรวจสอบข้อมูล", fieldErrors: fieldErrors(parsed.error.issues), values: echo(fd) };

  const dup = await findByPhone(parsed.data.phone);
  if (dup && dup.id !== id) return { error: `เบอร์นี้ใช้กับสมาชิก ${dup.code} แล้ว`, duplicateId: dup.id, values: echo(fd) };

  const [before] = await db.select().from(customers).where(eq(customers.id, id));
  if (!before) return { error: "ไม่พบลูกค้า" };
  await db.update(customers).set({ ...parsed.data, updatedAt: new Date() }).where(eq(customers.id, id));

  const changed = Object.keys(parsed.data).filter(
    (k) => String(before[k as keyof typeof before] ?? "") !== String(parsed.data[k as keyof typeof parsed.data] ?? ""),
  );
  await logAudit({ userId: user.id, action: "customer.update", entity: "customer", entityId: id, details: { fields: changed } });
  revalidatePath(`/customers/${id}`);
  redirect(`/customers/${id}?updated=1`);
}

const visitSchema = z.object({
  customerId: z.coerce.number().int().positive(),
  branchId: z.coerce.number().int().positive(),
  billNo: z.string().trim().min(1, "กรุณากรอกเลขที่บิล").max(40),
  amount: z.coerce.number().positive("ยอดต้องมากกว่า 0").max(1_000_000),
  guests: z.coerce.number().int().min(1).max(500).nullable(),
  note: z.string().max(200).nullable(),
});

export async function recordVisitAction(_prev: FormState, fd: FormData): Promise<FormState> {
  let user: CurrentUser;
  try {
    user = await requirePermission("visit.record");
  } catch (e) {
    return { error: (e as Error).message };
  }
  const parsed = visitSchema.safeParse({
    customerId: fd.get("customerId"),
    branchId: user.branchId ?? fd.get("branchId"), // scoped roles always record at their own branch
    billNo: fd.get("billNo"),
    amount: fd.get("amount"),
    guests: blank(fd.get("guests")),
    note: blank(fd.get("note")),
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const v = parsed.data;
  const [branch] = await db.select().from(branches).where(eq(branches.id, v.branchId));
  if (!branch) return { error: "ไม่พบสาขา" };

  const net = toSatang(v.amount);
  await ensureLaunchPointsReset();
  let result: { points: number; upgradedTo: string | null; couponCodes: string[] };
  try {
    result = await db.transaction(async (tx) => {
      const [t] = await tx
        .insert(transactions)
        .values({
          customerId: v.customerId, branchId: v.branchId, billNo: v.billNo, source: "manual",
          netAmountSatang: net, guests: v.guests, note: v.note, occurredAt: new Date(), createdById: user.id,
        })
        .returning();

      const tiers = await tx.select().from(membershipTiers);
      const [m] = await tx.select().from(memberships).where(eq(memberships.customerId, v.customerId));
      const currentTier = tiers.find((x) => x.id === m?.tierId) ?? tiers.sort((a, b) => a.rank - b.rank)[0];

      const points = pointsForBill(net, currentTier);
      if (points > 0)
        await tx.insert(pointsLedger).values({
          customerId: v.customerId, type: "earn", points, reason: `บิล ${v.billNo}`,
          transactionId: t.id, branchId: v.branchId, createdById: user.id,
        });

      // Upgrade only (downgrades are a periodic review, not triggered by a visit).
      const since = new Date(Date.now() - TIER_WINDOW_DAYS * 86_400_000);
      const [{ spend }] = await tx
        .select({ spend: sql<number>`coalesce(sum(${transactions.netAmountSatang}), 0)` })
        .from(transactions)
        .where(and(eq(transactions.customerId, v.customerId), gte(transactions.occurredAt, since)));
      const target = pickTier(tiers, Number(spend));
      let upgradedTo: string | null = null;
      if (m && target.rank > currentTier.rank) {
        await tx.update(memberships).set({ tierId: target.id, tierChangedAt: new Date() }).where(eq(memberships.id, m.id));
        upgradedTo = target.name;
      }
      const couponCodes = await issueYearEndCouponForBill(
        tx, t, branch.code,
        fd.get("yearEndDineIn") === "on" && exactMoneySatang(fd.get("amount")) === net,
      );
      return { points, upgradedTo, couponCodes };
    });
  } catch (e) {
    if (isUniqueViolation(e)) return { error: `บิล ${v.billNo} ของ ${branch.name} ถูกบันทึกไปแล้ว (กันบันทึกซ้ำ)` };
    throw e;
  }

  await logAudit({
    userId: user.id, action: "visit.record", entity: "customer", entityId: v.customerId, branchId: v.branchId,
    details: { billNo: v.billNo, amount: v.amount, points: result.points, upgradedTo: result.upgradedTo, couponCodes: result.couponCodes },
  });
  revalidatePath(`/customers/${v.customerId}`);
  if (result.couponCodes.length) {
    revalidatePath("/member/privileges");
    revalidatePath("/campaigns");
    revalidatePath("/redeem");
  }
  return {
    ok: `บันทึกบิล ${v.billNo} แล้ว` + (result.points ? ` · +${result.points} แต้ม` : "") +
      (result.upgradedTo ? ` · อัปเกรดเป็น ${result.upgradedTo}` : "") +
      (result.couponCodes.length ? ` · ได้รับคูปอง 100 บาท ${result.couponCodes.length} ใบ: ${result.couponCodes.join(", ")} (ใช้ 1–31 ม.ค. 2570)` : ""),
  };
}

export async function setMarketingConsentAction(fd: FormData) {
  const user = await requirePermission("customer.create");
  const customerId = Number(fd.get("customerId"));
  const granted = fd.get("granted") === "true";
  if (!customerId) throw new ForbiddenError("ไม่พบลูกค้า");
  await db.insert(customerConsents).values({ customerId, type: "marketing", granted, channel: "counter", recordedById: user.id });
  await logAudit({ userId: user.id, action: granted ? "consent.grant" : "consent.withdraw", entity: "customer", entityId: customerId, details: { type: "marketing" } });
  revalidatePath(`/customers/${customerId}`);
}

const adjustSchema = z.object({
  customerId: z.coerce.number().int().positive(),
  points: z.coerce.number().int().refine((x) => x !== 0, "จำนวนแต้มต้องไม่เป็น 0").refine((x) => Math.abs(x) <= 100_000, "จำนวนแต้มมากเกินไป"),
  reason: z.string().trim().min(5, "ต้องระบุเหตุผลอย่างน้อย 5 ตัวอักษร").max(200),
});

export async function adjustPointsAction(_prev: FormState, fd: FormData): Promise<FormState> {
  let user: CurrentUser;
  try {
    user = await requirePermission("points.adjust");
  } catch (e) {
    return { error: (e as Error).message };
  }
  const parsed = adjustSchema.safeParse({ customerId: fd.get("customerId"), points: fd.get("points"), reason: fd.get("reason") });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { customerId, points, reason } = parsed.data;

  await ensureLaunchPointsReset();
  const [{ balance }] = await db
    .select({ balance: sql<number>`coalesce(sum(${pointsLedger.points}), 0)` })
    .from(pointsLedger)
    .where(eq(pointsLedger.customerId, customerId));
  if (Number(balance) + points < 0) return { error: `แต้มคงเหลือไม่พอ (มี ${Number(balance)} แต้ม)` };

  await db.insert(pointsLedger).values({ customerId, type: "adjust", points, reason, createdById: user.id });
  await logAudit({ userId: user.id, action: "points.adjust", entity: "customer", entityId: customerId, details: { points, reason } });
  revalidatePath(`/customers/${customerId}`);
  return { ok: `ปรับแต้ม ${points > 0 ? "+" : ""}${points} แล้ว` };
}

export async function requestAdjustPointsAction(_prev: FormState, fd: FormData): Promise<FormState> {
  let user: CurrentUser;
  try {
    user = await requirePermission("points.requestAdjust");
  } catch (e) {
    return { error: (e as Error).message };
  }
  const parsed = adjustSchema.safeParse({ customerId: fd.get("customerId"), points: fd.get("points"), reason: fd.get("reason") });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { customerId, points, reason } = parsed.data;

  await ensureLaunchPointsReset();
  const [req] = await db
    .insert(pointAdjustmentRequests)
    .values({
      customerId,
      branchId: user.branchId,
      points,
      reason,
      requestedById: user.id,
    })
    .returning({ id: pointAdjustmentRequests.id });

  await logAudit({
    userId: user.id,
    action: "points.adjust.request",
    entity: "customer",
    entityId: customerId,
    branchId: user.branchId,
    details: { requestId: req.id, points, reason },
  });
  revalidatePath(`/customers/${customerId}`);
  revalidatePath("/membership/approvals");
  return { ok: `ส่งคำขอปรับแต้ม ${points > 0 ? "+" : ""}${points} ให้ BOM อนุมัติแล้ว` };
}

const tagSchema = z.object({
  customerId: z.coerce.number().int().positive(),
  tag: z.string().trim().min(1, "กรุณากรอกชื่อแท็ก").max(40, "แท็กยาวไม่เกิน 40 ตัวอักษร"),
});

export async function addCustomerTagAction(_prev: FormState, fd: FormData): Promise<FormState> {
  let user: CurrentUser;
  try {
    user = await requirePermission("customer.edit");
  } catch (e) {
    return { error: (e as Error).message };
  }
  const parsed = tagSchema.safeParse({ customerId: fd.get("customerId"), tag: fd.get("tag") });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { customerId, tag } = parsed.data;
  try {
    await db.insert(customerTags).values({ customerId, tag, createdById: user.id });
  } catch (e) {
    if (isUniqueViolation(e)) return { error: `มีแท็ก "${tag}" อยู่แล้ว` };
    throw e;
  }
  await logAudit({ userId: user.id, action: "customer.tag.add", entity: "customer", entityId: customerId, details: { tag } });
  revalidatePath(`/customers/${customerId}`);
  return { ok: `เพิ่มแท็ก "${tag}" แล้ว` };
}

export async function removeCustomerTagAction(fd: FormData) {
  const user = await requirePermission("customer.edit");
  const tagId = Number(fd.get("tagId"));
  const customerId = Number(fd.get("customerId"));
  if (!tagId || !customerId) throw new ForbiddenError("ข้อมูลไม่ครบ");
  const [deleted] = await db
    .delete(customerTags)
    .where(and(eq(customerTags.id, tagId), eq(customerTags.customerId, customerId)))
    .returning({ tag: customerTags.tag });
  if (deleted) {
    await logAudit({ userId: user.id, action: "customer.tag.remove", entity: "customer", entityId: customerId, details: { tag: deleted.tag } });
  }
  revalidatePath(`/customers/${customerId}`);
}

const noteSchema = z.object({
  customerId: z.coerce.number().int().positive(),
  note: z.string().trim().min(2, "กรุณากรอกบันทึกอย่างน้อย 2 ตัวอักษร").max(500, "บันทึกยาวไม่เกิน 500 ตัวอักษร"),
});

export async function addCustomerNoteAction(_prev: FormState, fd: FormData): Promise<FormState> {
  let user: CurrentUser;
  try {
    user = await requirePermission("customer.edit");
  } catch (e) {
    return { error: (e as Error).message };
  }
  const parsed = noteSchema.safeParse({ customerId: fd.get("customerId"), note: fd.get("note") });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { customerId, note } = parsed.data;
  await db.insert(customerNotes).values({ customerId, note, createdById: user.id });
  await logAudit({ userId: user.id, action: "customer.note.add", entity: "customer", entityId: customerId, details: { length: note.length } });
  revalidatePath(`/customers/${customerId}`);
  return { ok: "บันทึกหมายเหตุลูกค้าแล้ว" };
}
