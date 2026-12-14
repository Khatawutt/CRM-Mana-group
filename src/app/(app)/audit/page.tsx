import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { auditLogs, users } from "@/db/schema";
import { requirePagePermission } from "@/lib/session";
import { formatDateTime } from "@/lib/format";

export default async function AuditPage() {
  await requirePagePermission("audit.view");
  const logs = await db
    .select({ log: auditLogs, userName: users.name, role: users.role })
    .from(auditLogs)
    .leftJoin(users, eq(users.id, auditLogs.userId))
    .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
    .limit(200);

  return (
    <div className="space-y-6">
      <header>
        <p className="text-xs tracking-[0.2em] text-champagne-700 uppercase">CRM-11 Administration</p>
        <h1 className="font-display text-3xl">Audit Log</h1>
        <p className="text-sm text-muted">บันทึกการกระทำสำคัญทั้งหมด (สมัคร แก้ไข บันทึกบิล ปรับแต้ม ความยินยอม ตั้งค่า) · 200 รายการล่าสุด</p>
      </header>
      <div className="card overflow-x-auto p-0">
        <table className="w-full min-w-[720px]">
          <thead><tr><th className="th">เวลา</th><th className="th">ผู้ใช้</th><th className="th">การกระทำ</th><th className="th">รายการ</th><th className="th">รายละเอียด</th></tr></thead>
          <tbody>
            {logs.map(({ log, userName, role }) => (
              <tr key={log.id}>
                <td className="td text-xs whitespace-nowrap">{formatDateTime(log.createdAt)}</td>
                <td className="td text-xs">{userName ?? "system"}{role && <span className="text-muted"> · {role}</span>}</td>
                <td className="td font-mono text-xs">{log.action}</td>
                <td className="td text-xs">
                  {log.entity === "customer" && log.entityId ? (
                    <a href={`/customers/${log.entityId}`} className="underline">customer #{log.entityId}</a>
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
    </div>
  );
}
