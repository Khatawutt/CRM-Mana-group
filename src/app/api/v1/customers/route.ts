import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { branches, customerConsents, customers, memberships, membershipTiers } from "@/db/schema";
import { verifyApiKey } from "@/lib/api-auth";
import { logAudit } from "@/lib/audit";
import { logIntegrationEvent } from "@/lib/integration-events";
import { findByPhone } from "@/lib/customers";
import { customerCode, isValidThaiMobile, normalizePhone } from "@/lib/format";

const createCustomerSchema = z.object({
  firstName: z.string().trim().min(1).max(80),
  lastName: z.string().trim().max(80).optional().nullable(),
  nickname: z.string().trim().max(40).optional().nullable(),
  phone: z.string().min(8),
  lineId: z.string().trim().max(60).optional().nullable(),
  email: z.string().trim().email().optional().nullable(),
  birthday: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  branchCode: z.string().trim().optional(),
  favoriteMenu: z.string().trim().max(120).optional().nullable(),
  dietaryInfo: z.string().trim().max(200).optional().nullable(),
  isCorporate: z.boolean().optional(),
  companyName: z.string().trim().max(120).optional().nullable(),
  source: z.string().trim().max(40).optional(),
  privacyNoticeAccepted: z.boolean().default(true),
  marketingConsent: z.boolean().default(false),
});

export async function POST(request: Request) {
  if (!verifyApiKey(request.headers.get("x-api-key"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = createCustomerSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid payload" }, { status: 400 });
  }
  const v = parsed.data;
  if (!v.privacyNoticeAccepted) {
    return NextResponse.json({ error: "privacyNoticeAccepted must be true (PDPA)" }, { status: 400 });
  }

  const phone = normalizePhone(v.phone);
  if (!isValidThaiMobile(phone)) {
    return NextResponse.json({ error: "Invalid Thai phone number" }, { status: 400 });
  }

  const existing = await findByPhone(phone);
  if (existing) {
    await logIntegrationEvent({
      source: "api",
      eventType: "customer.create",
      externalId: phone,
      status: "duplicate",
      summary: `Duplicate phone matched existing member ${existing.code}`,
    });
    return NextResponse.json({
      ok: true,
      duplicate: true,
      customer: existing,
    });
  }

  let branchId: number | null = null;
  if (v.branchCode) {
    const [b] = await db.select({ id: branches.id }).from(branches).where(eq(branches.code, v.branchCode.toUpperCase()));
    if (!b) return NextResponse.json({ error: `Unknown branchCode: ${v.branchCode}` }, { status: 404 });
    branchId = b.id;
  }

  const created = await db.transaction(async (tx) => {
    const [c] = await tx
      .insert(customers)
      .values({
        code: `TMP-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        firstName: v.firstName,
        lastName: v.lastName ?? null,
        nickname: v.nickname ?? null,
        phone,
        lineId: v.lineId ?? null,
        email: v.email ?? null,
        birthday: v.birthday ?? null,
        preferredBranchId: branchId,
        registeredBranchId: branchId,
        favoriteMenu: v.favoriteMenu ?? null,
        dietaryInfo: v.dietaryInfo ?? null,
        isCorporate: v.isCorporate ?? false,
        companyName: v.companyName ?? null,
        source: v.source ?? "api",
      })
      .returning({ id: customers.id });
    const code = customerCode(c.id);
    await tx.update(customers).set({ code }).where(eq(customers.id, c.id));
    const [entryTier] = await tx.select().from(membershipTiers).orderBy(membershipTiers.rank).limit(1);
    if (entryTier) {
      await tx.insert(memberships).values({ customerId: c.id, tierId: entryTier.id });
    }
    await tx.insert(customerConsents).values([
      { customerId: c.id, type: "privacy_notice", granted: true, channel: v.source ?? "api" },
      { customerId: c.id, type: "marketing", granted: v.marketingConsent, channel: v.source ?? "api" },
    ]);
    return { id: c.id, code };
  });

  await logAudit({
    userId: null,
    action: "api.customer.create",
    entity: "customer",
    entityId: created.id,
    branchId,
    details: { code: created.code, source: v.source ?? "api", marketingConsent: v.marketingConsent },
  });
  await logIntegrationEvent({
    source: "api",
    eventType: "customer.create",
    externalId: created.code,
    status: "processed",
    summary: `Registered ${created.code} (${v.firstName})`,
  });

  return NextResponse.json({ ok: true, duplicate: false, customerId: created.id, code: created.code }, { status: 201 });
}
