import "server-only";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { auth } from "@/auth";
import { db } from "@/db";
import { users, type Role } from "@/db/schema";
import { can, type Permission } from "@/lib/permissions";

export type CurrentUser = { id: number; name: string; email: string; role: Role; branchId: number | null };

/** Loads the signed-in user fresh from the DB (so role / branch changes apply at once). */
export async function getCurrentUser(): Promise<CurrentUser | null> {
  const session = await auth();
  const id = Number(session?.user?.id);
  if (!id) return null;
  const [u] = await db.select().from(users).where(eq(users.id, id));
  if (!u || !u.active) return null;
  return { id: u.id, name: u.name, email: u.email, role: u.role, branchId: u.branchId };
}

export async function requireUser() {
  const u = await getCurrentUser();
  if (!u) redirect("/login");
  return u;
}

export class ForbiddenError extends Error {
  constructor(message = "ไม่มีสิทธิ์ดำเนินการนี้") {
    super(message);
  }
}

/** For server actions / route handlers: throws instead of redirecting. */
export async function requirePermission(perm: Permission) {
  const u = await getCurrentUser();
  if (!u) throw new ForbiddenError("กรุณาเข้าสู่ระบบ");
  if (!can(u.role, perm)) throw new ForbiddenError();
  return u;
}

/** For pages: redirect to dashboard-safe page when not allowed. */
export async function requirePagePermission(perm: Permission) {
  const u = await requireUser();
  if (!can(u.role, perm)) redirect("/forbidden");
  return u;
}

/** Branch the user may act in. Scoped roles are locked to their own branch. */
export function allowedBranchIds(u: CurrentUser, all: number[]) {
  return u.branchId === null ? all : all.filter((id) => id === u.branchId);
}
