import { asc } from "drizzle-orm";
import { db } from "@/db";
import { branches } from "@/db/schema";
import { requirePagePermission } from "@/lib/session";
import { getAllLineBranchConfigs, isLineBranchConnected } from "@/lib/line";
import { FoodStoryImportForm } from "./import-form";

export const dynamic = "force-dynamic";

export default async function IntegrationsPage() {
  await requirePagePermission("audit.view");
  const allBranches = await db.select({ id: branches.id, code: branches.code, name: branches.name }).from(branches).orderBy(asc(branches.id));
  const lineConfigs = getAllLineBranchConfigs();
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL ?? "https://mana-smart-crm.vercel.app").replace(/\/$/, "");
  const hasPosKey = Boolean(process.env.POS_API_KEY);

  return (
    <div className="space-y-6">
      <header>
        <p className="text-xs tracking-[0.2em] text-champagne-700 uppercase">Integrations · LINE OA &amp; POS</p>
        <h1 className="font-display text-3xl">เชื่อม LINE OA &amp; FoodStory POS</h1>
        <p className="text-sm text-muted">
          รองรับการเชื่อม LINE OA แยกตามสาขา (Reply ฟรี 0 โควตาสำหรับเช็กแต้มและเชื่อมเบอร์โทร) และนำเข้ายอดบิลจาก FoodStory POS
        </p>
      </header>

      <section className="space-y-3">
        <h2 className="font-semibold">1. LINE Official Account (แยก 2 สาขา)</h2>
        <div className="grid gap-4 lg:grid-cols-2">
          {lineConfigs.map((cfg) => {
            const connected = isLineBranchConnected(cfg);
            const webhookUrl = `${appUrl}${cfg.webhookPath}`;
            const regUrl = `${appUrl}/member/register?branch=${cfg.branchCode}`;
            const memberUrl = `${appUrl}/member/login`;
            return (
              <article key={cfg.slug} className="card space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="font-display text-2xl">{cfg.branchName}</h3>
                    <p className="font-mono text-xs text-muted">{cfg.basicId || "ยังไม่ระบุ @ID"}</p>
                  </div>
                  <span className={`chip ${connected ? "bg-success/10 text-success" : "bg-amber-100 text-amber-900"}`}>
                    {connected ? "เชื่อมต่อแล้ว (Live)" : "รอใส่ Channel Token"}
                  </span>
                </div>
                <dl className="space-y-2 text-xs">
                  <div>
                    <dt className="text-muted">Webhook URL (นำไปวางใน LINE Developers → Messaging API)</dt>
                    <dd className="mt-0.5 rounded bg-ivory px-2.5 py-1.5 font-mono break-all select-all">{webhookUrl}</dd>
                  </div>
                  <div>
                    <dt className="text-muted">ลิงก์ Rich Menu — บัตรสมาชิก / เช็กแต้ม</dt>
                    <dd className="mt-0.5 rounded bg-ivory px-2.5 py-1.5 font-mono break-all select-all">{memberUrl}</dd>
                  </div>
                  <div>
                    <dt className="text-muted">ลิงก์ Rich Menu — สมัครสมาชิกใหม่สาขานี้</dt>
                    <dd className="mt-0.5 rounded bg-ivory px-2.5 py-1.5 font-mono break-all select-all">{regUrl}</dd>
                  </div>
                  <div className="pt-1 text-muted">
                    Env Keys ที่ต้องตั้งบน Vercel: <code className="font-mono">{cfg.secretEnvName}</code>,{" "}
                    <code className="font-mono">{cfg.tokenEnvName}</code>
                  </div>
                </dl>
              </article>
            );
          })}
        </div>
        <div className="card text-xs text-muted space-y-1">
          <p className="font-medium text-charcoal">ความสามารถของ Webhook (ใช้ Reply API ฟรี ไม่หักโควตาข้อความ 300 ข้อความ/เดือน)</p>
          <ul className="list-disc pl-5 space-y-0.5">
            <li>ลูกค้าแอดเพื่อนใหม่ → ตอบกลับพร้อมลิงก์สมัครสมาชิกประจำสาขา</li>
            <li>ลูกค้าพิมพ์เบอร์โทรศัพท์ในแชท → เชื่อมบัญชี LINE กับสมาชิกอัตโนมัติ และตอบกลับระดับสมาชิก แต้มคงเหลือ และคูปอง</li>
            <li>ลูกค้าพิมพ์คำว่า &ldquo;เช็กแต้ม&rdquo; / &ldquo;แต้ม&rdquo; / &ldquo;คูปอง&rdquo; → ตอบกลับยอดแต้มและสิทธิ์ล่าสุดทันที</li>
          </ul>
        </div>
      </section>

      <section className="card space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="font-semibold">2. FoodStory POS — นำเข้าบิลยอดขาย (CSV)</h2>
            <p className="text-xs text-muted">
              อัปโหลดไฟล์รายงานยอดขายรายบิลที่ Export จาก FoodStory POS · ระบบกันบิลซ้ำอัตโนมัติ จับคู่เบอร์สมาชิก คำนวณแต้ม (25 บาท = 1 แต้ม) และอัปเกรดระดับทันที
            </p>
          </div>
          <span className={`chip ${hasPosKey ? "bg-success/10 text-success" : "bg-ivory text-muted"}`}>
            {hasPosKey ? "POS API Key พร้อมใช้" : "ยังไม่มี POS API Key"}
          </span>
        </div>
        <FoodStoryImportForm branches={allBranches} />
        <div className="rounded-lg bg-ivory p-3 text-xs text-muted space-y-1">
          <p className="font-medium text-charcoal">คอลัมน์ CSV ที่รองรับอัตโนมัติ (ไทย/อังกฤษ):</p>
          <p>เลขที่บิล (<code>bill_no</code> / เลขที่บิล / receipt) · ยอดสุทธิ (<code>net_amount</code> / ยอดสุทธิ / total) · วันที่ (<code>date</code> / วันที่) · เบอร์โทร (<code>phone</code> / เบอร์โทร · ถ้ามี) · จำนวนลูกค้า (<code>guests</code> / จำนวนคน · ถ้ามี)</p>
          <p className="pt-1">สำหรับเชื่อมต่ออัตโนมัติแบบ Real-time (เมื่อ FoodStory / LMWN อนุมัติ Partner API): ส่งเข้ามาที่ <code className="font-mono">POST {appUrl}/api/v1/transactions</code> พร้อม header <code className="font-mono">x-api-key</code></p>
        </div>
      </section>
    </div>
  );
}
