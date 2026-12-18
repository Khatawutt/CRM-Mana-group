import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { isProductionMode } from "@/lib/app-mode";
import { LoginForm } from "./login-form";

export default async function LoginPage() {
  if (await getCurrentUser()) redirect("/");
  return (
    <main className="flex min-h-screen items-center justify-center bg-emerald px-4">
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center text-ivory">
          <p className="font-display text-4xl tracking-[0.3em]">MANA</p>
          <p className="mt-1 text-[11px] tracking-[0.35em] text-champagne">SMART CRM</p>
        </div>
        <div className="rounded-2xl bg-ivory p-6 shadow-xl">
          <h1 className="mb-1 text-lg font-semibold">เข้าสู่ระบบ</h1>
          <p className="mb-5 text-xs text-muted">Customer Intelligence &amp; Privilege</p>
          <LoginForm />
        </div>
        {isProductionMode ? (
          <div className="mt-6 text-center text-xs text-champagne-100">
            <a href="/member/login" className="text-champagne underline">เข้าสู่ระบบสำหรับสมาชิก (Member App) →</a>
          </div>
        ) : (
          <div className="mt-6 rounded-xl border border-champagne/30 p-4 text-xs text-champagne-100">
            <p className="mb-2 font-medium text-champagne">บัญชีทดลอง (Development) · รหัสผ่าน demo1234</p>
            <ul className="space-y-0.5 font-mono text-[11px] opacity-90">
              <li>owner@demo.local — Owner</li>
              <li>bom@demo.local — Brand &amp; Operation Manager</li>
              <li>sup.garden@demo.local — Supervisor Garden</li>
              <li>staff.garden@demo.local — Staff Garden</li>
              <li>sup.ratcha@demo.local — Supervisor Ratchayothin</li>
              <li>staff.ratcha@demo.local — Staff Ratchayothin</li>
            </ul>
            <a href="/member/login" className="mt-3 inline-block text-champagne underline">ดูหน้าแอปสำหรับลูกค้า (Member App) →</a>
          </div>
        )}
      </div>
    </main>
  );
}
