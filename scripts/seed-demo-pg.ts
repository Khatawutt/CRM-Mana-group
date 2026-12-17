// Migrate and seed a fresh DEVELOPMENT PostgreSQL (Neon) database with synthetic demo data.
// Guardrails:
// 1. Requires ALLOW_DEMO_SEED=true AND DATABASE_URL.
// 2. Refuses to insert if `customers` already contains rows (never overwrites existing data).
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { desc, eq, sql } from "drizzle-orm";
import bcrypt from "bcryptjs";
import * as s from "../src/db/schema";
import { MANA_REWARDS, MANA_TIERS, pickTier, pointsForBill } from "../src/lib/membership";
import { DEFAULT_AUTOMATION_RULES } from "../src/lib/spec-modules";
import { customerCode } from "../src/lib/format";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is required.");
  process.exit(1);
}
if (process.env.ALLOW_DEMO_SEED !== "true") {
  console.error("Refusing to seed PostgreSQL without ALLOW_DEMO_SEED=true.");
  process.exit(1);
}

// Deterministic RNG matching scripts/setup-db.ts so demo phones/accounts stay predictable.
let seed = 20261206;
const rand = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
const pick = <T,>(arr: readonly T[]) => arr[Math.floor(rand() * arr.length)];
const between = (a: number, b: number) => a + Math.floor(rand() * (b - a + 1));

const FIRST = ["สมชาย", "สมหญิง", "ณัฐพล", "ปิยะดา", "ธนพร", "กิตติ", "วรรณา", "อรุณี", "ชยพล", "ศิริพร", "พิมพ์ชนก", "ภูริ", "ณิชา", "ธีรภัทร", "กมลวรรณ", "อนันต์", "จิราพร", "ปกรณ์", "สุภาวดี", "วีรยุทธ", "ชนิดา", "ศุภชัย", "รัตนา", "เอกชัย", "พัชรี", "ธนวัฒน์", "นภัสสร", "ภาณุ", "มณีรัตน์", "ปวีณา"];
const LAST = ["ใจดี", "สุขสันต์", "ทองคำ", "ศรีสวัสดิ์", "วงศ์ไทย", "แสงทอง", "บุญมา", "รุ่งเรือง", "พิทักษ์", "ชัยมงคล", "สายสุวรรณ", "อินทร์แก้ว", "ประเสริฐ", "มั่นคง", "เจริญผล"];
const NICK = ["บิ๊ก", "ฝน", "มิ้นท์", "เบียร์", "แนน", "ต้น", "ปุ๊", "โอ๊ต", "แพรว", "เจ", "นุ่น", "บอส", "ฟ้า", "กอล์ฟ", "ใบเตย", null, null];
const MENU = ["Truffle Pasta", "Tom Yum Goong", "Signature Steak", "Green Curry", "Matcha Latte", "Garden Salad", "Crab Fried Rice", "Mango Sticky Rice", null];
const DIET = ["แพ้กุ้ง", "แพ้ถั่ว", "ไม่ทานเนื้อวัว", "มังสวิรัติ", "แพ้นม", null, null, null, null, null, null, null];
const SOURCE = ["walk-in", "QR", "LINE", "website", "referral"];
const COMPANY = ["บริษัท ตัวอย่าง จำกัด", "Demo Corp Co., Ltd.", "บริษัท ทดสอบ เทรดดิ้ง จำกัด", "Sample Holdings"];

async function main() {
  const client = postgres(url!, { max: 1 });
  const db = drizzle(client, { schema: s });

  try {
    console.log("Running Drizzle migrations against Neon/PostgreSQL...");
    await migrate(db, { migrationsFolder: "./drizzle" });

    const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(s.customers);
    if (count > 0) {
      console.log(`Database already has ${count} customers — skipping demo seed.`);
      return;
    }

    const [garden, ratcha] = await db
      .insert(s.branches)
      .values([
        { code: "GARDEN", name: "MANA Garden", concept: "Family & Lifestyle" },
        { code: "RATCHAYOTHIN", name: "MANA Ratchayothin", concept: "Dining & Social" },
      ])
      .returning();

    const hash = await bcrypt.hash("demo1234", 10);
    const users = await db
      .insert(s.users)
      .values([
        { email: "owner@demo.local", name: "Demo Owner", role: "owner", passwordHash: hash },
        { email: "bom@demo.local", name: "Demo Brand & Operation Manager", role: "bom", passwordHash: hash },
        { email: "sup.garden@demo.local", name: "Demo Supervisor Garden", role: "supervisor", branchId: garden.id, passwordHash: hash },
        { email: "staff.garden@demo.local", name: "Demo Staff Garden", role: "staff", branchId: garden.id, passwordHash: hash },
        { email: "sup.ratcha@demo.local", name: "Demo Supervisor Ratchayothin", role: "supervisor", branchId: ratcha.id, passwordHash: hash },
        { email: "staff.ratcha@demo.local", name: "Demo Staff Ratchayothin", role: "staff", branchId: ratcha.id, passwordHash: hash },
      ])
      .returning();
    const staffBy = (branchId: number) => users.find((u) => u.role === "staff" && u.branchId === branchId)!;

    const tiers = await db.insert(s.membershipTiers).values(MANA_TIERS).returning();
    const memberTier = tiers.find((t) => t.code === "LAVENDER")!;
    const rewardRows = await db.insert(s.rewards).values(MANA_REWARDS).returning();

    const now = new Date();
    const DAY = 86_400_000;
    const N = 320;
    const usedPhones = new Set<string>();

    // Build all customers in batches for fast remote seeding on Neon.
    const customerValues = [];
    const perCustomerPlan: {
      branchId: number;
      otherBranchId: number;
      isCorporate: boolean;
      joinedAt: Date;
      joinedDaysAgo: number;
      marketing: boolean;
    }[] = [];

    for (let i = 0; i < N; i++) {
      const branch = rand() < 0.55 ? garden : ratcha;
      const other = branch.id === garden.id ? ratcha : garden;
      let phone: string;
      do phone = "09000" + String(between(0, 99999)).padStart(5, "0");
      while (usedPhones.has(phone));
      usedPhones.add(phone);

      const isCorporate = rand() < 0.05;
      const joinedDaysAgo = between(0, 420);
      const joinedAt = new Date(now.getTime() - joinedDaysAgo * DAY - between(0, 10) * 3_600_000);
      const birthday = new Date(Date.UTC(between(1965, 2003), between(0, 11), between(1, 28)));

      customerValues.push({
        code: customerCode(i + 1),
        firstName: pick(FIRST),
        lastName: pick(LAST),
        nickname: pick(NICK),
        phone,
        lineId: rand() < 0.6 ? `demo_line_${i}` : null,
        birthday: birthday.toISOString().slice(0, 10),
        preferredBranchId: branch.id,
        favoriteMenu: pick(MENU),
        dietaryInfo: pick(DIET),
        isCorporate,
        companyName: isCorporate ? pick(COMPANY) : null,
        source: pick(SOURCE),
        registeredBranchId: branch.id,
        createdById: staffBy(branch.id).id,
        createdAt: joinedAt,
        updatedAt: joinedAt,
      });
      perCustomerPlan.push({
        branchId: branch.id,
        otherBranchId: other.id,
        isCorporate,
        joinedAt,
        joinedDaysAgo,
        marketing: rand() < 0.68,
      });
    }

    const insertedCustomers = await db.insert(s.customers).values(customerValues).returning();
    const consentBatch: (typeof s.customerConsents.$inferInsert)[] = [];
    const membershipBatch: (typeof s.memberships.$inferInsert)[] = [];
    const txBatch: (typeof s.transactions.$inferInsert)[] = [];

    for (let i = 0; i < insertedCustomers.length; i++) {
      const c = insertedCustomers[i];
      const plan = perCustomerPlan[i];
      consentBatch.push(
        { customerId: c.id, type: "privacy_notice", granted: true, channel: "counter", createdAt: plan.joinedAt },
        { customerId: c.id, type: "marketing", granted: plan.marketing, channel: "counter", createdAt: plan.joinedAt },
      );
      membershipBatch.push({ customerId: c.id, tierId: memberTier.id, joinedAt: plan.joinedAt, tierChangedAt: plan.joinedAt });

      const profile = rand();
      let visitCount = profile < 0.2 ? between(8, 24) : profile < 0.55 ? between(2, 6) : profile < 0.85 ? 1 : 0;
      if (plan.isCorporate) visitCount = between(1, 4);
      const lastActiveDaysAgo = profile > 0.7 ? between(30, Math.max(31, plan.joinedDaysAgo)) : between(0, Math.min(40, plan.joinedDaysAgo));
      const spendBase = plan.isCorporate ? between(15_000, 60_000) : profile < 0.2 ? between(1_200, 3_500) : between(500, 2_200);

      const dates: Date[] = [];
      for (let v = 0; v < visitCount; v++) {
        const span = Math.max(0, plan.joinedDaysAgo - lastActiveDaysAgo);
        const daysAgo = v === 0 ? lastActiveDaysAgo : lastActiveDaysAgo + between(0, span);
        dates.push(new Date(now.getTime() - daysAgo * DAY - between(0, 8) * 3_600_000));
      }
      dates.sort((a, b) => a.getTime() - b.getTime());

      for (const [v, occurredAt] of dates.entries()) {
        const bId = rand() < 0.8 ? plan.branchId : plan.otherBranchId;
        const bCode = bId === garden.id ? "G" : "R";
        const net = Math.round(spendBase * (0.6 + rand() * 0.9)) * 100;
        txBatch.push({
          customerId: c.id,
          branchId: bId,
          billNo: `DEMO-${bCode}-${c.id}-${v + 1}`,
          source: "manual",
          netAmountSatang: net,
          guests: between(1, plan.isCorporate ? 30 : 6),
          occurredAt,
          createdById: staffBy(bId).id,
          createdAt: occurredAt,
        });
      }
    }

    await db.insert(s.customerConsents).values(consentBatch);
    await db.insert(s.memberships).values(membershipBatch);

    const insertedTxs: (typeof s.transactions.$inferSelect)[] = [];
    for (let i = 0; i < txBatch.length; i += 250) {
      const chunk = await db.insert(s.transactions).values(txBatch.slice(i, i + 250)).returning();
      insertedTxs.push(...chunk);
    }

    const earnBatch: (typeof s.pointsLedger.$inferInsert)[] = [];
    for (const tx of insertedTxs) {
      if (!tx.customerId) continue;
      const pts = pointsForBill(tx.netAmountSatang, memberTier);
      if (pts > 0) {
        earnBatch.push({
          customerId: tx.customerId,
          type: "earn",
          points: pts,
          reason: `บิล ${tx.billNo}`,
          transactionId: tx.id,
          branchId: tx.branchId,
          createdById: tx.createdById,
          createdAt: tx.occurredAt,
        });
      }
    }
    for (let i = 0; i < earnBatch.length; i += 250) {
      await db.insert(s.pointsLedger).values(earnBatch.slice(i, i + 250));
    }

    // Assign tiers from 2-year spending.
    const spends = await client<{ customer_id: number; spend: string }[]>`
      select customer_id, coalesce(sum(net_amount_satang), 0) as spend
      from transactions
      where occurred_at >= now() - interval '730 days' and customer_id is not null
      group by customer_id
    `;
    for (const row of spends) {
      const tier = pickTier(tiers, Number(row.spend));
      if (tier.id !== memberTier.id) {
        await db.update(s.memberships).set({ tierId: tier.id }).where(eq(s.memberships.customerId, row.customer_id));
      }
    }

    // Sample redemptions
    const balances = await client<{ customer_id: number; balance: number }[]>`
      select customer_id, sum(points)::int as balance
      from points_ledger
      group by customer_id
      having sum(points) >= 100
    `;
    const redeemBatch: (typeof s.pointsLedger.$inferInsert)[] = [];
    for (const b of balances) {
      if (rand() > 0.35) continue;
      const affordable = rewardRows.filter((r) => r.pointsCost <= b.balance);
      const r = pick(affordable);
      const [lastTx] = await db
        .select()
        .from(s.transactions)
        .where(eq(s.transactions.customerId, b.customer_id))
        .orderBy(desc(s.transactions.occurredAt))
        .limit(1);
      redeemBatch.push({
        customerId: b.customer_id,
        type: "redeem",
        points: -r.pointsCost,
        reason: `แลก ${r.name}`,
        branchId: lastTx?.branchId ?? garden.id,
        createdById: lastTx ? staffBy(lastTx.branchId).id : null,
        createdAt: lastTx ? new Date(lastTx.occurredAt.getTime() + 60_000) : now,
      });
    }
    if (redeemBatch.length > 0) {
      await db.insert(s.pointsLedger).values(redeemBatch);
    }

    const bom = users.find((u) => u.role === "bom")!;
    const sup = users.find((u) => u.role === "supervisor")!;
    const [welcomeCamp, vipCamp] = await db
      .insert(s.campaigns)
      .values([
        {
          code: "WELCOMEBACK",
          name: "คิดถึงนะ! Welcome Back MANA",
          type: "at_risk",
          targetSegment: "at_risk",
          discountText: "รับฟรีเครื่องดื่มซิกเนเจอร์ 1 แก้ว เมื่อทานครบ 800 บาท",
          description: "สำหรับสมาชิกที่ไม่ได้กลับมา 45–90 วัน (เฉพาะลูกค้าที่ยินยอมรับข่าวสาร)",
          endsAt: "2026-12-31",
          createdById: bom.id,
        },
        {
          code: "SAGEVIP",
          name: "MANA SAGE Exclusive Dessert",
          type: "vip",
          targetSegment: "vip",
          discountText: "ฟรีของหวานประจำวัน 1 ที่ สำหรับสมาชิก SAGE",
          description: "สิทธิพิเศษเฉพาะสมาชิกระดับ SAGE ใช้ได้ทั้งสองสาขา",
          endsAt: "2026-12-31",
          createdById: bom.id,
        },
      ])
      .returning();

    const sampleCusts = insertedCustomers.slice(0, 12);
    await db
      .insert(s.coupons)
      .values(
        sampleCusts.slice(0, 8).map((c, idx) => ({
          campaignId: idx < 4 ? welcomeCamp.id : vipCamp.id,
          customerId: c.id,
          code: `${idx < 4 ? "WELCOME" : "SAGEVIP"}-${String(c.id).padStart(5, "0")}`,
          status: (idx === 0 || idx === 4 ? "used" : "active") as "used" | "active",
          usedAt: idx === 0 || idx === 4 ? new Date(now.getTime() - 2 * DAY) : null,
          usedBranchId: idx === 0 ? garden.id : idx === 4 ? ratcha.id : null,
          expiresAt: "2026-12-31",
        })),
      )
      .onConflictDoNothing();

    await db.insert(s.pointAdjustmentRequests).values({
      customerId: sampleCusts[0].id,
      branchId: garden.id,
      points: 40,
      reason: "ตกหล่นบันทึกบิลโต๊ะ 12 ช่วงระบบ POS หน้าร้านขัดข้อง (DEMO)",
      requestedById: sup.id,
    });

    await db.insert(s.reservations).values([
      {
        customerId: sampleCusts[0].id,
        branchId: garden.id,
        guestName: `${sampleCusts[0].firstName} ${sampleCusts[0].lastName ?? ""}`.trim(),
        phone: sampleCusts[0].phone,
        partySize: 4,
        reservedFor: new Date(now.getTime() + 4 * 3_600_000),
        status: "confirmed",
        source: "line",
        note: "ขอโต๊ะโซนสวน",
        createdById: sup.id,
      },
      {
        customerId: sampleCusts[1].id,
        branchId: ratcha.id,
        guestName: `${sampleCusts[1].firstName} ${sampleCusts[1].lastName ?? ""}`.trim(),
        phone: sampleCusts[1].phone,
        partySize: 6,
        reservedFor: new Date(now.getTime() + 26 * 3_600_000),
        status: "pending",
        source: "web",
        note: "เลี้ยงวันเกิด เตรียมเค้ก",
        createdById: bom.id,
      },
    ]);

    const [corp1, corp2] = await db
      .insert(s.corporateAccounts)
      .values([
        { companyName: "บริษัท ตัวอย่าง เทค จำกัด", contactName: "คุณแพรว HR", phone: "0819991111", email: "hr@example-tech.local" },
        { companyName: "Demo Finance Holdings", contactName: "คุณกอล์ฟ Admin", phone: "0819992222", email: "admin@demofin.local" },
      ])
      .returning();

    await db.insert(s.eventLeads).values([
      {
        corporateAccountId: corp1.id,
        branchId: garden.id,
        title: "Townhall Lunch Box 120 กล่อง",
        contactName: "คุณแพรว HR",
        phone: "0819991111",
        eventType: "lunch_box",
        eventDate: "2026-12-28",
        guests: 120,
        estimatedValueSatang: 3_600_000,
        status: "quoted",
        assignedToId: bom.id,
      },
      {
        corporateAccountId: corp2.id,
        branchId: ratcha.id,
        title: "Executive Year-End Private Dinner",
        contactName: "คุณกอล์ฟ Admin",
        phone: "0819992222",
        eventType: "private_event",
        eventDate: "2026-12-22",
        guests: 45,
        estimatedValueSatang: 8_500_000,
        status: "won",
        assignedToId: bom.id,
      },
      {
        branchId: garden.id,
        title: "งานเลี้ยงฉลองทีม 30 ท่าน",
        contactName: "คุณบอส",
        phone: "0891112233",
        eventType: "catering",
        eventDate: "2026-12-10",
        guests: 30,
        estimatedValueSatang: 4_500_000,
        status: "lost",
        assignedToId: bom.id,
      },
    ]);

    await db.insert(s.feedback).values([
      {
        customerId: sampleCusts[0].id,
        branchId: garden.id,
        rating: 5,
        category: "food",
        comment: "อาหารอร่อยมาก บรรยากาศร่มรื่น พนักงานดูแลดีครับ",
        status: "resolved",
        resolutionNote: "ขอบคุณลูกค้าแล้ว",
        resolvedById: sup.id,
        resolvedAt: now,
      },
      {
        customerId: sampleCusts[2].id,
        branchId: ratcha.id,
        rating: 2,
        category: "service",
        comment: "ช่วงเย็นวันศุกร์รออาหารค่อนข้างนานครับ",
        status: "open",
      },
    ]);

    await db
      .insert(s.automationRules)
      .values(DEFAULT_AUTOMATION_RULES.map((r) => ({ ...r, enabled: false })))
      .onConflictDoNothing();

    await db
      .insert(s.customerTags)
      .values([
        { customerId: sampleCusts[0].id, tag: "VIP Family", createdById: bom.id },
        { customerId: sampleCusts[0].id, tag: "Garden Zone", createdById: sup.id },
        { customerId: sampleCusts[1].id, tag: "Birthday Month", createdById: bom.id },
        { customerId: sampleCusts[2].id, tag: "Corporate Lead", createdById: bom.id },
      ])
      .onConflictDoNothing();

    await db.insert(s.customerNotes).values([
      {
        customerId: sampleCusts[0].id,
        note: "ลูกค้าประจำวันอาทิตย์ ชอบโต๊ะโซนสวนใกล้ต้นไม้ใหญ่ เสิร์ฟน้ำอุ่นก่อนอาหาร",
        createdById: sup.id,
      },
      {
        customerId: sampleCusts[1].id,
        note: "สอบถามแพ็กเกจจัดเลี้ยงวันเกิดสำหรับ 10 ท่านไว้เมื่อเดือนก่อน",
        createdById: bom.id,
      },
    ]);

    await db.insert(s.integrationEvents).values([
      {
        source: "pos",
        eventType: "transaction.ingest",
        externalId: "GARDEN:DEMO-POS-1001",
        status: "processed",
        summary: "POS bill DEMO-POS-1001 (1,850 THB) · +74 pts",
      },
      {
        source: "reservation",
        eventType: "reservation.create",
        externalId: "RES-DEMO-01",
        status: "processed",
        summary: `${sampleCusts[0].firstName} · 4 ท่าน @ GARDEN`,
      },
      {
        source: "line",
        eventType: "line.follow",
        externalId: "demo-webhook-001",
        status: "mock",
        summary: "LINE follow event received (Dev Mock: no outbound reply)",
      },
    ]);

    await db.insert(s.auditLogs).values({
      action: "system.seed",
      entity: "database",
      details: { customers: N, transactions: insertedTxs.length, env: "development-cloud", note: "Synthetic demo data" },
    });

    console.log(`✓ Neon Development DB seeded: ${insertedCustomers.length} customers, ${insertedTxs.length} bills.`);
    console.log(`  Sample Member App login phone: ${sampleCusts[0].phone} (OTP: 123456)`);
  } finally {
    await client.end();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
