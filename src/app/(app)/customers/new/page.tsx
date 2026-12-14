import { db } from "@/db";
import { branches } from "@/db/schema";
import { requirePagePermission } from "@/lib/session";
import { CustomerForm } from "../customer-form";
import { createCustomerAction } from "../actions";

export default async function NewCustomerPage() {
  const user = await requirePagePermission("customer.create");
  const all = await db.select({ id: branches.id, name: branches.name }).from(branches);
  return (
    <div className="space-y-6">
      <header>
        <p className="text-xs tracking-[0.2em] text-champagne-700 uppercase">CRM-01 Customer</p>
        <h1 className="font-display text-3xl">สมัครสมาชิกใหม่</h1>
        <p className="text-sm text-muted">ระบบตรวจเบอร์โทรซ้ำอัตโนมัติ ลูกค้า 1 คนมี Customer ID เดียว ใช้ได้ทั้ง 2 สาขา</p>
      </header>
      <CustomerForm action={createCustomerAction} branches={all} defaultBranchId={user.branchId} mode="create" />
    </div>
  );
}
