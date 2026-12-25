import Link from "next/link";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { auditLogs, integrationEvents, users } from "@/db/schema";
import { requirePagePermission } from "@/lib/session";
import { formatDateTime } from "@/lib/format";

const STATUS_STYLE: Record<string, string> = {
  processed: "bg-emerald/10 text-emerald",
  duplicate: "bg-amber-100 text-amber-800",
  rejected: "bg-red-100 text-red-700",
  mock: "bg-slate-100 text-slate-700",
};

const API_ENDPOINTS = [
  { method: "POST", path: "/api/v1/customers", desc: "สมัครสมาชิกใหม่ (กันซ้ำตามเบอร์โทร + PDPA)" },
  { method: "GET", path: "/api/v1/customers/search", desc: "ค้นหาสมาชิกด้วยชื่อ เบอร์โทร หรือรหัสสมาชิก" },
  { method: "GET", path: "/api/v1/customers/:id", desc: "ดูโปรไฟล์ ประวัติบิล แต้ม การจอง แท็ก และหมายเหตุ" },
  { method: "PATCH", path: "/api/v1/customers/:id", desc: "อัปเดตข้อมูลลูกค้า" },
  { method: "POST", path: "/api/v1/transactions", desc: "รับข้อมูลบิลจาก POS (กันซ้ำ + สะสมแต้มอัตโนมัติ)" },
  { method: "POST", path: "/api/v1/points/redeem", desc: "แลกแต้มรับสิทธิพิเศษ (รองรับ idempotencyKey)" },
  { method: "POST", path: "/api/v1/points/reset-campaign", desc: "ตรวจสถานะ / รีเซ็ตแต้มช่วงทดสอบเป็น 0 สำหรับเริ่มแคมเปญ 1/1/2570" },
  { method: "POST", path: "/api/v1/reservations", desc: "รับข้อมูลการจองโต๊ะจากเว็บ / Store Bot" },
  { method: "POST", path: "/api/v1/events/leads", desc: "บันทึกลีดลูกค้าองค์กรและงานจัดเลี้ยง" },
  { method: "GET", path: "/api/v1/dashboard", desc: "ดึงสรุป KPI สำหรับ MANA Command Center" },
  { method: "POST", path: "/api/v1/webhooks/line/:branch", desc: "รับ LINE OA Event แยกสาขา (garden / ratchayothin · Reply ฟรี)" },
] as const;

export default async function AuditPage({ searchParams }: PageProps<"/audit">) {
  await requirePagePermission("audit.view");
  const sp = await searchParams;
  const tab = sp.tab === "integrations" ? "integrations" : "audit";

  const [logs, events] = await Promise.all([
    db
      .select({ log: auditLogs, userName: users.name, role: users.role })
      .from(auditLogs)
      .leftJoin(users, eq(users.id, auditLogs.userId))
      .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
      .limit(200),
    db.select().from(integrationEvents).orderBy(desc(integrationEvents.createdAt), desc(integrationEvents.id)).limit(100),
  ]);

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs tracking-[0.2em] text-champagne-700 uppercase">CRM-11 Administration &amp; Governance</p>
          <h1 className="font-display text-3xl">Audit Log &amp; API Integrations</h1>
          <p className="text-sm text-muted">
            บันทึกการกระทำสำคัญในระบบ (200 รายการล่าสุด) และประวัติการเชื่อมต่อ API / POS / LINE Webhook (100 รายการล่าสุด)
          </p>
        </div>
        <div className="flex overflow-hidden rounded-lg border border-line bg-white text-sm">
          <Link href="/audit" className={`px-3.5 py-1.5 ${tab === "audit" ? "bg-emerald text-ivory" : "hover:bg-ivory"}`}>
            Audit Log ({logs.length})
          </Link>
          <Link href="/audit?tab=integrations" className={`px-3.5 py-1.5 ${tab === "integrations" ? "bg-emerald text-ivory" : "hover:bg-ivory"}`}>
            Integration Events ({events.length})
          </Link>
        </div>
      </header>

      {tab === "audit" ? (
        <div className="card overflow-x-auto p-0">
          <table className="w-full min-w-[720px]">
            <thead>
              <tr>
                <th className="th">เวลา</th>
                <th className="th">ผู้ใช้</th>
                <th className="th">การกระทำ</th>
                <th className="th">รายการ</th>
                <th className="th">รายละเอียด</th>
              </tr>
            </thead>
            <tbody>
              {logs.map(({ log, userName, role }) => (
                <tr key={log.id}>
                  <td className="td text-xs whitespace-nowrap">{formatDateTime(log.createdAt)}</td>
                  <td className="td text-xs">
                    {userName ?? "system"}
                    {role && <span className="text-muted"> · {role}</span>}
                  </td>
                  <td className="td font-mono text-xs">{log.action}</td>
                  <td className="td text-xs">
                    {log.entity === "customer" && log.entityId ? (
                      <Link href={`/customers/${log.entityId}`} className="underline">
                        customer #{log.entityId}
                      </Link>
                    ) : (
                      `${log.entity}${log.entityId ? ` ${log.entityId}` : ""}`
                    )}
                  </td>
                  <td className="td max-w-md truncate font-mono text-[11px] text-muted" title={JSON.stringify(log.details)}>
                    {log.details ? JSON.stringify(log.details) : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="space-y-6">
          <section className="card overflow-x-auto p-0">
            <h2 className="px-5 pt-5 pb-2 font-semibold">Integration Event Log</h2>
            <table className="w-full min-w-[720px]">
              <thead>
                <tr>
                  <th className="th">เวลา</th>
                  <th className="th">แหล่งที่มา</th>
                  <th className="th">Event</th>
                  <th className="th">Ref</th>
                  <th className="th">สถานะ</th>
                  <th className="th">สรุป</th>
                </tr>
              </thead>
              <tbody>
                {events.map((ev) => (
                  <tr key={ev.id}>
                    <td className="td text-xs whitespace-nowrap">{formatDateTime(ev.createdAt)}</td>
                    <td className="td font-mono text-xs uppercase">{ev.source}</td>
                    <td className="td font-mono text-xs">{ev.eventType}</td>
                    <td className="td font-mono text-xs text-muted">{ev.externalId ?? "—"}</td>
                    <td className="td text-xs">
                      <span className={`chip ${STATUS_STYLE[ev.status] ?? "bg-ivory text-charcoal"}`}>{ev.status}</span>
                    </td>
                    <td className="td text-xs text-charcoal">{ev.summary ?? "—"}</td>
                  </tr>
                ))}
                {events.length === 0 && (
                  <tr>
                    <td colSpan={6} className="td py-6 text-center text-muted">
                      ยังไม่มีเหตุการณ์จาก API / Webhook
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </section>

          <section className="card overflow-x-auto p-0">
            <div className="px-5 pt-5 pb-2">
              <h2 className="font-semibold">Spec v1.0 API Contract (10 Endpoints)</h2>
              <p className="text-xs text-muted">ยืนยันตัวตนด้วย header <code className="font-mono">x-api-key</code> (LINE Webhook ใช้ <code className="font-mono">x-line-signature</code>)</p>
            </div>
            <table className="w-full min-w-[600px]">
              <thead>
                <tr>
                  <th className="th">Method</th>
                  <th className="th">Endpoint</th>
                  <th className="th">หน้าที่</th>
                </tr>
              </thead>
              <tbody>
                {API_ENDPOINTS.map((ep) => (
                  <tr key={`${ep.method}-${ep.path}`}>
                    <td className="td font-mono text-xs font-semibold text-emerald">{ep.method}</td>
                    <td className="td font-mono text-xs">{ep.path}</td>
                    <td className="td text-xs text-muted">{ep.desc}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </div>
      )}
    </div>
  );
}
