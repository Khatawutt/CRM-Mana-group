import { asc, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { automationLogs, automationRules, customers } from "@/db/schema";
import { requirePagePermission } from "@/lib/session";
import { DEFAULT_AUTOMATION_RULES } from "@/lib/spec-modules";
import { formatDateTime } from "@/lib/format";
import { runMockAutomationAction, toggleAutomationRuleAction } from "./actions";

export default async function AutomationPage() {
  await requirePagePermission("automation.manage");

  // Ensure the 8 default Spec v1.0 rules exist (idempotent).
  let rules = await db.select().from(automationRules).orderBy(asc(automationRules.id));
  if (rules.length === 0) {
    await db
      .insert(automationRules)
      .values(DEFAULT_AUTOMATION_RULES.map((r) => ({ ...r, enabled: false })))
      .onConflictDoNothing();
    rules = await db.select().from(automationRules).orderBy(asc(automationRules.id));
  }

  const logs = await db
    .select({
      log: automationLogs,
      code: customers.code,
    })
    .from(automationLogs)
    .leftJoin(customers, eq(customers.id, automationLogs.customerId))
    .orderBy(desc(automationLogs.createdAt))
    .limit(30);

  return (
    <div className="space-y-6">
      <header>
        <p className="text-xs tracking-[0.2em] text-champagne-700 uppercase">CRM-09 Marketing Automation · Mock Mode</p>
        <h1 className="font-display text-3xl">Marketing Automation</h1>
        <p className="text-sm text-muted">
          กฎการตลาดอัตโนมัติ 8 ข้อตาม Spec v1.0 (เริ่มต้นปิดทั้งหมด) · โหมดพัฒนาใช้ <strong>Mock Messaging</strong> เท่านั้น ไม่ส่งข้อความถึงลูกค้าจริง
        </p>
      </header>

      <section className="grid gap-3 md:grid-cols-2">
        {rules.map((r) => (
          <article key={r.id} className="card flex flex-col justify-between gap-3">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] text-champagne-700">{r.key}</span>
                <span className={`chip ${r.enabled ? "bg-success/10 text-success" : "bg-ivory text-muted"}`}>
                  {r.enabled ? "เปิด (Mock Mode)" : "ปิด"}
                </span>
              </div>
              <h2 className="mt-1 font-semibold">{r.name}</h2>
              <p className="text-xs text-muted">Trigger: {r.triggerEvent}</p>
              <p className="mt-1.5 text-sm">{r.actionText}</p>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
              <form action={toggleAutomationRuleAction}>
                <input type="hidden" name="id" value={r.id} />
                <input type="hidden" name="enabled" value={String(!r.enabled)} />
                <button className={r.enabled ? "btn-ghost px-3 py-1.5 text-xs" : "btn-primary px-3 py-1.5 text-xs"}>
                  {r.enabled ? "ปิดกฎนี้" : "เปิดกฎ (Mock)"}
                </button>
              </form>
              <form action={runMockAutomationAction}>
                <input type="hidden" name="key" value={r.key} />
                <button className="btn-accent px-3 py-1.5 text-xs">จำลองการส่ง (Mock)</button>
              </form>
            </div>
          </article>
        ))}
      </section>

      <section className="card overflow-x-auto p-0">
        <h2 className="px-5 pt-5 pb-2 font-semibold">Mock Delivery Log (30 รายการล่าสุด · ไม่ส่งถึงลูกค้าจริง)</h2>
        <table className="w-full min-w-[680px]">
          <thead>
            <tr>
              <th className="th">เวลา</th>
              <th className="th">กฎ</th>
              <th className="th">ช่องทาง</th>
              <th className="th">ข้อความจำลอง</th>
            </tr>
          </thead>
          <tbody>
            {logs.map(({ log, code }) => (
              <tr key={log.id}>
                <td className="td text-xs">{formatDateTime(log.createdAt)}</td>
                <td className="td font-mono text-xs">{log.ruleKey}</td>
                <td className="td"><span className="chip bg-ivory text-charcoal">{log.channel}</span></td>
                <td className="td text-xs">
                  {log.messagePreview}
                  {code && <span className="ml-1 font-mono text-muted">({code})</span>}
                </td>
              </tr>
            ))}
            {logs.length === 0 && (
              <tr><td colSpan={4} className="td py-6 text-center text-muted">ยังไม่มีประวัติการจำลองส่ง — กดปุ่ม &ldquo;จำลองการส่ง (Mock)&rdquo; ด้านบนเพื่อทดสอบ</td></tr>
            )}
          </tbody>
        </table>
      </section>
    </div>
  );
}
