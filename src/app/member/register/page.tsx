import Link from "next/link";
import { db } from "@/db";
import { branches } from "@/db/schema";
import { RegisterForm } from "./register-form";
import { cookies } from "next/headers";
import { verifyMemberTicket } from "@/lib/member-auth";

// QR code at each branch can link to /member/register?branch=GARDEN (or RATCHAYOTHIN)
export default async function MemberRegisterPage({ searchParams }: PageProps<"/member/register">) {
  const sp = await searchParams;
  const ticket = verifyMemberTicket((await cookies()).get("mana_registration_ticket")?.value ?? "", "register");
  const all = await db.select({ id: branches.id, code: branches.code, name: branches.name }).from(branches);
  const fromQr = all.find((b) => b.code === String(sp.branch ?? "").toUpperCase());
  return (
    <main className="px-5 pt-8 pb-12">
      <Link href="/member/login" className="text-sm text-muted">← กลับ</Link>
      <p className="mt-4 text-[11px] tracking-[0.3em] text-champagne-700">MANA MEMBERSHIP</p>
      <h1 className="font-display text-3xl">สมัครสมาชิก</h1>
      <p className="mb-6 text-sm text-muted">สะสมแต้มและรับสิทธิพิเศษได้ทั้ง MANA Garden และ MANA Ratchayothin</p>
      <RegisterForm
        branches={all}
        defaultBranchId={fromQr?.id ?? all[0]?.id}
        phone={ticket?.phone ?? ""}
      />
    </main>
  );
}
