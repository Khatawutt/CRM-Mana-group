import Link from "next/link";
import { redirect } from "next/navigation";
import { getMember } from "@/lib/member-session";
import { isProductionMode } from "@/lib/app-mode";
import { MemberLoginForm } from "./login-form";

export default async function MemberLoginPage() {
  if (await getMember()) redirect("/member");
  const lineReady = Boolean(process.env.LINE_CHANNEL_ID);
  return (
    <main className="flex min-h-[calc(100vh-24px)] flex-col bg-emerald px-6 pt-16 pb-10 text-ivory">
      <div className="text-center">
        <p className="font-display text-5xl tracking-[0.3em]">MANA</p>
        <p className="mt-2 text-[11px] tracking-[0.4em] text-champagne">MEMBERSHIP</p>
        <p className="mt-6 text-sm text-ivory/80">MANA Garden · MANA Ratchayothin</p>
      </div>
      <div className="mt-10 rounded-2xl bg-ivory p-6 text-charcoal">
        <h1 className="text-lg font-semibold">เข้าสู่ระบบสมาชิก</h1>
        <p className="mb-5 text-xs text-muted">ใช้เบอร์โทรศัพท์ที่ลงทะเบียนไว้{lineReady ? " หรือบัญชี LINE" : ""}</p>
        {lineReady && (
          <div className="mb-4 border-b border-line pb-4">
            <a
              href="/api/member/line"
              className="flex w-full items-center justify-center rounded-lg bg-[#06C755] px-4 py-2.5 text-sm font-semibold text-white hover:opacity-95"
            >
              เข้าสู่ระบบด้วย LINE
            </a>
          </div>
        )}
        <MemberLoginForm />
      </div>
      <p className="mt-6 text-center text-sm text-ivory/80">
        ยังไม่เป็นสมาชิก?{" "}
        <Link href="/member/register" className="font-medium text-champagne underline">สมัครสมาชิกฟรี</Link>
      </p>
      {!isProductionMode && (
        <p className="mt-auto pt-10 text-center text-[11px] text-ivory/50">
          เวอร์ชันจริงจะเข้าสู่ระบบผ่าน LINE (LIFF)
        </p>
      )}
    </main>
  );
}
