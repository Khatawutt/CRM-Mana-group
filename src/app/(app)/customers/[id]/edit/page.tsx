import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { branches, customers } from "@/db/schema";
import { requirePagePermission } from "@/lib/session";
import { CustomerForm } from "../../customer-form";
import { updateCustomerAction } from "../../actions";

export default async function EditCustomerPage({ params }: PageProps<"/customers/[id]/edit">) {
  await requirePagePermission("customer.edit");
  const { id } = await params;
  const [c] = await db.select().from(customers).where(eq(customers.id, Number(id)));
  if (!c) notFound();
  const all = await db.select({ id: branches.id, name: branches.name }).from(branches);
  return (
    <div className="space-y-6">
      <header>
        <p className="text-xs tracking-[0.2em] text-champagne-700 uppercase">{c.code}</p>
        <h1 className="font-display text-3xl">แก้ไขข้อมูลลูกค้า</h1>
      </header>
      <CustomerForm action={updateCustomerAction} branches={all} initial={c} mode="edit" />
    </div>
  );
}
