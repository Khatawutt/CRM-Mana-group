"use server";

import { revalidatePath } from "next/cache";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { ROLES, users } from "@/db/schema";
import { requirePermission, type CurrentUser } from "@/lib/session";
import { logAudit } from "@/lib/audit";

export type UserFormState = { error?: string; ok?: string } | null;

const createUserSchema = z.object({
  email: z.string().trim().toLowerCase().email("อีเมลไม่ถูกต้อง"),
  name: z.string().trim().min(2, "กรุณากรอกชื่อ-นามสกุล").max(100),
  password: z.string().min(8, "รหัสผ่านต้องมีอย่างน้อย 8 ตัวอักษร").max(100),
  role: z.enum(ROLES),
  branchId: z.preprocess(
    (v) => (v === "" || v === null || v === undefined ? null : Number(v)),
    z.number().int().positive().nullable(),
  ),
});

export async function createUserAction(_prev: UserFormState, fd: FormData): Promise<UserFormState> {
  let actor: CurrentUser;
  try {
    actor = await requirePermission("users.manage");
  } catch (e) {
    return { error: (e as Error).message };
  }

  const parsed = createUserSchema.safeParse({
    email: fd.get("email"),
    name: fd.get("name"),
    password: fd.get("password"),
    role: fd.get("role"),
    branchId: fd.get("branchId"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const { email, name, password, role } = parsed.data;
  if (role === "bom") {
    const existingBom = await db.select({ id: users.id }).from(users).where(eq(users.role, "bom")).limit(1);
    if (existingBom.length > 0) {
      return { error: "มีบัญชี Brand & Operation Manager (ผู้ดูแลสูงสุด) ได้เพียง 1 บัญชีเท่านั้น" };
    }
  }
  const needsBranch = role === "supervisor" || role === "staff";
  const branchId = needsBranch ? parsed.data.branchId : null;
  if (needsBranch && !branchId) return { error: "Supervisor และ Staff ต้องระบุสาขาที่รับผิดชอบ" };

  const passwordHash = await bcrypt.hash(password, 10);
  try {
    const [created] = await db
      .insert(users)
      .values({ email, name, passwordHash, role, branchId, active: true })
      .returning({ id: users.id });
    await logAudit({
      userId: actor.id,
      action: "user.create",
      entity: "user",
      entityId: created.id,
      branchId,
      details: { email, role },
    });
  } catch (e) {
    const err = e as { code?: string; cause?: { code?: string } };
    if (err?.code === "23505" || err?.cause?.code === "23505") return { error: "อีเมลนี้ถูกใช้งานแล้ว" };
    throw e;
  }

  revalidatePath("/users");
  return { ok: `สร้างบัญชี ${email} เรียบร้อยแล้ว` };
}

const updateUserSchema = z.object({
  id: z.coerce.number().int().positive(),
  name: z.string().trim().min(2, "กรุณากรอกชื่อ").max(100),
  role: z.enum(ROLES),
  branchId: z.preprocess(
    (v) => (v === "" || v === null || v === undefined ? null : Number(v)),
    z.number().int().positive().nullable(),
  ),
  active: z.boolean(),
  newPassword: z.preprocess(
    (v) => (typeof v === "string" && v.trim() !== "" ? v.trim() : null),
    z.string().min(8, "รหัสผ่านใหม่ต้องมีอย่างน้อย 8 ตัวอักษร").max(100).nullable(),
  ),
});

export async function updateUserAction(_prev: UserFormState, fd: FormData): Promise<UserFormState> {
  let actor: CurrentUser;
  try {
    actor = await requirePermission("users.manage");
  } catch (e) {
    return { error: (e as Error).message };
  }

  const parsed = updateUserSchema.safeParse({
    id: fd.get("id"),
    name: fd.get("name"),
    role: fd.get("role"),
    branchId: fd.get("branchId"),
    active: fd.get("active") === "on",
    newPassword: fd.get("newPassword"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const { id, name, role, active, newPassword } = parsed.data;
  if (id === actor.id && (!active || (role !== "owner" && role !== "bom"))) {
    return { error: "ไม่สามารถปิดการใช้งานหรือลดสิทธิ์บัญชีของตัวเองได้" };
  }

  const needsBranch = role === "supervisor" || role === "staff";
  const branchId = needsBranch ? parsed.data.branchId : null;
  if (needsBranch && !branchId) return { error: "Supervisor และ Staff ต้องระบุสาขาที่รับผิดชอบ" };

  const [before] = await db.select().from(users).where(eq(users.id, id));
  if (!before) return { error: "ไม่พบบัญชีพนักงาน" };

  if (before.role === "bom" && (role !== "bom" || !active)) {
    return { error: "ไม่สามารถเปลี่ยนสิทธิ์หรือปิดการใช้งานบัญชี Brand & Operation Manager (ผู้ดูแลสูงสุด) ได้" };
  }
  if (role === "bom" && before.role !== "bom") {
    const existingBom = await db.select({ id: users.id }).from(users).where(eq(users.role, "bom")).limit(1);
    if (existingBom.length > 0) {
      return { error: "มีบัญชี Brand & Operation Manager (ผู้ดูแลสูงสุด) ได้เพียง 1 บัญชีเท่านั้น" };
    }
  }

  const updates: Partial<typeof users.$inferInsert> = { name, role, branchId, active };
  if (newPassword) updates.passwordHash = await bcrypt.hash(newPassword, 10);

  await db.update(users).set(updates).where(eq(users.id, id));
  await logAudit({
    userId: actor.id,
    action: "user.update",
    entity: "user",
    entityId: id,
    branchId,
    details: { role, active, passwordReset: Boolean(newPassword) },
  });
  revalidatePath("/users");
  return { ok: "บันทึกข้อมูลพนักงานแล้ว" };
}
