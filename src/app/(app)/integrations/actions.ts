"use server";

import { revalidatePath } from "next/cache";
import { and, eq, gte, sql } from "drizzle-orm";
import { db } from "@/db";
import { branches, customers, memberships, membershipTiers, pointsLedger, transactions } from "@/db/schema";
import { requirePermission } from "@/lib/session";
import { parseFoodStoryCsv } from "@/lib/foodstory-import";
import { pickTier, pointsForBill, TIER_WINDOW_DAYS } from "@/lib/membership";
import { toSatang } from "@/lib/format";
import { logAudit } from "@/lib/audit";
import { logIntegrationEvent } from "@/lib/integration-events";
import { ensureLaunchPointsReset } from "@/lib/points-reset";

export type ImportPosState = {
  error?: string;
  ok?: string;
  summary?: {
    totalRows: number;
    imported: number;
    duplicates: number;
    matchedMembers: number;
    pointsAwarded: number;
    upgraded: number;
    skippedInvalid: number;
  };
} | null;

export async function importFoodStoryCsvAction(_prev: ImportPosState, fd: FormData): Promise<ImportPosState> {
  const user = await requirePermission("audit.view");
  const branchId = Number(fd.get("branchId"));
  const file = fd.get("file");

  if (!branchId) return { error: "กรุณาเลือกสาขา" };
  if (!(file instanceof File) || file.size === 0) return { error: "กรุณาเลือกไฟล์ CSV ที่ Export จาก FoodStory POS" };
  if (file.size > 5 * 1024 * 1024) return { error: "ไฟล์มีขนาดใหญ่เกิน 5 MB กรุณาแบ่งไฟล์ตามช่วงวันที่" };

  const [branch] = await db.select().from(branches).where(eq(branches.id, branchId));
  if (!branch) return { error: "ไม่พบสาขาที่เลือก" };

  const text = await file.text();
  const parsed = parseFoodStoryCsv(text);
  if (parsed.error) return { error: parsed.error };
  if (parsed.rows.length === 0) return { error: "ไม่พบแถวรายการบิลที่นำเข้าได้ในไฟล์นี้" };

  await ensureLaunchPointsReset();
  const tiers = await db.select().from(membershipTiers);
  const since = new Date(Date.now() - TIER_WINDOW_DAYS * 86_400_000);

  let imported = 0;
  let duplicates = 0;
  let matchedMembers = 0;
  let pointsAwarded = 0;
  let upgraded = 0;

  for (const row of parsed.rows) {
    let customerId: number | null = null;
    if (row.phone) {
      const [c] = await db.select({ id: customers.id }).from(customers).where(eq(customers.phone, row.phone));
      customerId = c?.id ?? null;
    }

    const net = toSatang(row.netAmountBaht);
    const res = await db.transaction(async (tx) => {
      const [existing] = await tx
        .select({ id: transactions.id })
        .from(transactions)
        .where(and(eq(transactions.branchId, branch.id), eq(transactions.billNo, row.billNo)));
      if (existing) return { duplicate: true as const, points: 0, upgraded: false };

      const [t] = await tx
        .insert(transactions)
        .values({
          customerId,
          branchId: branch.id,
          billNo: row.billNo,
          source: "foodstory-csv",
          netAmountSatang: net,
          guests: row.guests,
          occurredAt: row.occurredAt,
          note: row.note ?? `FoodStory CSV (${file.name})`,
        })
        .returning({ id: transactions.id });

      if (!customerId) return { duplicate: false as const, points: 0, upgraded: false };

      const [m] = await tx.select().from(memberships).where(eq(memberships.customerId, customerId));
      const currentTier = tiers.find((x) => x.id === m?.tierId) ?? tiers.sort((a, b) => a.rank - b.rank)[0];
      const points = pointsForBill(net, currentTier);
      if (points > 0) {
        await tx.insert(pointsLedger).values({
          customerId,
          type: "earn",
          points,
          reason: `FoodStory บิล ${row.billNo}`,
          transactionId: t.id,
          branchId: branch.id,
        });
      }

      const [{ spend }] = await tx
        .select({ spend: sql<number>`coalesce(sum(${transactions.netAmountSatang}), 0)` })
        .from(transactions)
        .where(and(eq(transactions.customerId, customerId), gte(transactions.occurredAt, since)));
      const target = pickTier(tiers, Number(spend));
      let didUpgrade = false;
      if (m && target.rank > currentTier.rank) {
        await tx.update(memberships).set({ tierId: target.id, tierChangedAt: new Date() }).where(eq(memberships.id, m.id));
        didUpgrade = true;
      }
      return { duplicate: false as const, points, upgraded: didUpgrade };
    });

    if (res.duplicate) {
      duplicates++;
    } else {
      imported++;
      if (customerId) matchedMembers++;
      pointsAwarded += res.points;
      if (res.upgraded) upgraded++;
    }
  }

  const summary = {
    totalRows: parsed.rows.length,
    imported,
    duplicates,
    matchedMembers,
    pointsAwarded,
    upgraded,
    skippedInvalid: parsed.skipped,
  };

  await logAudit({
    userId: user.id,
    action: "pos.foodstory.csv_import",
    entity: "integration",
    branchId: branch.id,
    details: { fileName: file.name, ...summary },
  });
  await logIntegrationEvent({
    source: "pos",
    eventType: "foodstory.csv_import",
    externalId: `${branch.code}:${file.name}`,
    status: "processed",
    summary: `FoodStory CSV (${branch.name}): นำเข้า ${imported} บิล, ซ้ำ ${duplicates}, สมาชิกตรง ${matchedMembers}, แจก ${pointsAwarded} แต้ม`,
    payload: summary,
  });

  revalidatePath("/integrations");
  revalidatePath("/dashboard");
  revalidatePath("/customers");
  revalidatePath("/audit");

  return {
    ok: `นำเข้าบิล ${branch.name} สำเร็จ ${imported} รายการ (ข้ามบิลซ้ำ ${duplicates} · จับคู่สมาชิก ${matchedMembers} · แจก ${pointsAwarded} แต้ม)`,
    summary,
  };
}
