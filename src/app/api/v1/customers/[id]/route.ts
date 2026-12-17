import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { branches, customers, feedback } from "@/db/schema";
import { verifyApiKey } from "@/lib/api-auth";
import { logAudit } from "@/lib/audit";
import { logIntegrationEvent } from "@/lib/integration-events";
import { findByPhone, getCustomer } from "@/lib/customers";
import { isValidThaiMobile, normalizePhone } from "@/lib/format";

const patchSchema = z.object({
  firstName: z.string().trim().min(1).max(80).optional(),
  lastName: z.string().trim().max(80).nullable().optional(),
  nickname: z.string().trim().max(40).nullable().optional(),
  phone: z.string().min(8).optional(),
  lineId: z.string().trim().max(60).nullable().optional(),
  email: z.string().trim().email().nullable().optional(),
  birthday: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  branchCode: z.string().trim().nullable().optional(),
  favoriteMenu: z.string().trim().max(120).nullable().optional(),
  dietaryInfo: z.string().trim().max(200).nullable().optional(),
  isCorporate: z.boolean().optional(),
  companyName: z.string().trim().max(120).nullable().optional(),
});

async function resolveCustomerId(rawId: string): Promise<number | null> {
  if (/^\d+$/.test(rawId)) return Number(rawId);
  const [byCode] = await db.select({ id: customers.id }).from(customers).where(eq(customers.code, rawId.toUpperCase()));
  return byCode?.id ?? null;
}

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!verifyApiKey(request.headers.get("x-api-key"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id: rawId } = await context.params;
  const id = await resolveCustomerId(rawId);
  if (!id) return NextResponse.json({ error: "Customer not found" }, { status: 404 });

  const data = await getCustomer(id);
  if (!data) return NextResponse.json({ error: "Customer not found" }, { status: 404 });

  const memberFeedback = await db
    .select()
    .from(feedback)
    .where(eq(feedback.customerId, id))
    .orderBy(desc(feedback.createdAt))
    .limit(20);

  return NextResponse.json({
    ok: true,
    customer: {
      id: data.customer.id,
      code: data.customer.code,
      firstName: data.customer.firstName,
      lastName: data.customer.lastName,
      nickname: data.customer.nickname,
      phone: data.customer.phone,
      lineId: data.customer.lineId,
      email: data.customer.email,
      birthday: data.customer.birthday,
      favoriteMenu: data.customer.favoriteMenu,
      dietaryInfo: data.customer.dietaryInfo,
      isCorporate: data.customer.isCorporate,
      companyName: data.customer.companyName,
      segment: data.segment,
      tier: data.membership?.tier ? { code: data.membership.tier.code, name: data.membership.tier.name } : null,
      marketingConsent: data.consents.marketing?.granted ?? false,
      tags: data.tags.map((t) => t.tag),
    },
    stats: {
      points: data.stats.points,
      visits: data.stats.visits,
      totalBaht: data.stats.totalSatang / 100,
      avgBaht: data.stats.avgSatang / 100,
      tierSpendBaht: data.stats.tierSpendSatang / 100,
      lastVisitAt: data.stats.lastVisitAt,
    },
    recentTransactions: data.transactions.slice(0, 20).map((t) => ({
      id: t.id,
      billNo: t.billNo,
      branchId: t.branchId,
      netAmountBaht: t.netAmountSatang / 100,
      guests: t.guests,
      occurredAt: t.occurredAt,
    })),
    recentLedger: data.ledger.slice(0, 20),
    recentReservations: data.reservations,
    recentFeedback: memberFeedback,
    notes: data.notes,
  });
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!verifyApiKey(request.headers.get("x-api-key"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id: rawId } = await context.params;
  const id = await resolveCustomerId(rawId);
  if (!id) return NextResponse.json({ error: "Customer not found" }, { status: 404 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid payload" }, { status: 400 });
  }
  const v = parsed.data;

  const updates: Record<string, unknown> = { updatedAt: new Date() };
  if (v.firstName !== undefined) updates.firstName = v.firstName;
  if (v.lastName !== undefined) updates.lastName = v.lastName;
  if (v.nickname !== undefined) updates.nickname = v.nickname;
  if (v.lineId !== undefined) updates.lineId = v.lineId;
  if (v.email !== undefined) updates.email = v.email;
  if (v.birthday !== undefined) updates.birthday = v.birthday;
  if (v.favoriteMenu !== undefined) updates.favoriteMenu = v.favoriteMenu;
  if (v.dietaryInfo !== undefined) updates.dietaryInfo = v.dietaryInfo;
  if (v.isCorporate !== undefined) updates.isCorporate = v.isCorporate;
  if (v.companyName !== undefined) updates.companyName = v.companyName;

  if (v.phone !== undefined) {
    const phone = normalizePhone(v.phone);
    if (!isValidThaiMobile(phone)) return NextResponse.json({ error: "Invalid Thai phone number" }, { status: 400 });
    const dup = await findByPhone(phone);
    if (dup && dup.id !== id) return NextResponse.json({ error: `Phone already belongs to ${dup.code}` }, { status: 409 });
    updates.phone = phone;
  }

  if (v.branchCode !== undefined) {
    if (v.branchCode === null) {
      updates.preferredBranchId = null;
    } else {
      const [b] = await db.select({ id: branches.id }).from(branches).where(eq(branches.code, v.branchCode.toUpperCase()));
      if (!b) return NextResponse.json({ error: `Unknown branchCode: ${v.branchCode}` }, { status: 404 });
      updates.preferredBranchId = b.id;
    }
  }

  const changedFields = Object.keys(updates).filter((k) => k !== "updatedAt");
  if (changedFields.length === 0) {
    return NextResponse.json({ error: "No fields provided to update" }, { status: 400 });
  }

  const [updated] = await db
    .update(customers)
    .set(updates)
    .where(eq(customers.id, id))
    .returning({ id: customers.id, code: customers.code });
  if (!updated) return NextResponse.json({ error: "Customer not found" }, { status: 404 });

  await logAudit({
    userId: null,
    action: "api.customer.update",
    entity: "customer",
    entityId: updated.id,
    details: { fields: changedFields },
  });
  await logIntegrationEvent({
    source: "api",
    eventType: "customer.update",
    externalId: updated.code,
    status: "processed",
    summary: `Updated ${updated.code}: ${changedFields.join(", ")}`,
  });

  return NextResponse.json({ ok: true, customerId: updated.id, code: updated.code, updatedFields: changedFields });
}
