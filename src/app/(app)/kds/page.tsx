import { asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { branches } from "@/db/schema";
import { requirePagePermission } from "@/lib/session";
import { can } from "@/lib/permissions";
import { KdsBoard } from "./KdsBoard";

export default async function KdsPage() {
  const user = await requirePagePermission("kds.view");

  const availableBranches = user.branchId === null
    ? await db.select({ id: branches.id, code: branches.code, name: branches.name }).from(branches).orderBy(asc(branches.id))
    : await db.select({ id: branches.id, code: branches.code, name: branches.name }).from(branches).where(eq(branches.id, user.branchId));

  const initialBranchCode = availableBranches[0]?.code ?? "GARDEN";

  return (
    <KdsBoard
      branches={availableBranches}
      initialBranchCode={initialBranchCode}
      canTransition={can(user.role, "kds.transition")}
    />
  );
}
