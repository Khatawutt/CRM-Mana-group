// Reset the LOCAL development database and fill it with synthetic demo data.
// Never point this at a real database. Run with the dev server stopped:  npm run db:reset
import { rmSync, mkdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { desc, eq } from "drizzle-orm";
import bcrypt from "bcryptjs";
import * as s from "../src/db/schema";
import { MANA_REWARDS, MANA_TIERS, pickTier, pointsForBill } from "../src/lib/membership";
import { DEFAULT_AUTOMATION_RULES } from "../src/lib/spec-modules";
import { customerCode } from "../src/lib/format";
import { acquireLock, lockOwner } from "../src/db/local-lock";

const DATA_DIR = process.env.PGLITE_DIR ?? "./.data/pglite";
if (process.env.DATABASE_URL) {
  console.error("DATABASE_URL is set — refusing to run the demo seed. This script is local-only.");
  process.exit(1);
}

// Deterministic RNG so every reset gives the same demo data.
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
  const owner = lockOwner(DATA_DIR);
  if (owner) {
    console.error(
      `\n✗ ยังมีโปรแกรมเปิดฐานข้อมูลอยู่ (PID ${owner}) — น่าจะเป็น npm run dev\n` +
        `  ปิดหน้าต่างนั้นก่อน (Ctrl+C) หรือรัน: taskkill /PID ${owner} /F แล้วรัน npm run db:reset อีกครั้ง\n`,
    );
    process.exit(1);
  }
  acquireLock(DATA_DIR);
  rmSync(DATA_DIR, { recursive: true, force: true });
  mkdirSync(DATA_DIR, { recursive: true });
  const client = new PGlite(DATA_DIR);
  const db = drizzle(client, { schema: s });
  await migrate(db, { migrationsFolder: "./drizzle" });

  const [garden, ratcha] = await db
    .insert(s.branches)
    .values([
      { code: "GARDEN", name: "MANA Garden", concept: "Family & Lifestyle" },
      { code: "RATCHAYOTHIN", name: "MANA Ratchayothin", concept: "Dining & Social" },
    ])
    .returning();

  // Demo logins (local development only). Password for all: demo1234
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

    const [c] = await db
      .insert(s.customers)
      .values({
        code: "TEMP-" + i,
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
      })
      .returning();
    await db.update(s.customers).set({ code: customerCode(c.id) }).where(eq(s.customers.id, c.id));

    await db.insert(s.customerConsents).values([
      { customerId: c.id, type: "privacy_notice", granted: true, channel: "counter", createdAt: joinedAt },
      { customerId: c.id, type: "marketing", granted: rand() < 0.68, channel: "counter", createdAt: joinedAt },
    ]);

    // Visit pattern: loyal / occasional / one-off / drifting away
    const profile = rand();
    let visitCount = profile < 0.2 ? between(8, 24) : profile < 0.55 ? between(2, 6) : profile < 0.85 ? 1 : 0;
    if (isCorporate) visitCount = between(1, 4);
    const lastActiveDaysAgo = profile > 0.7 ? between(30, Math.max(31, joinedDaysAgo)) : between(0, Math.min(40, joinedDaysAgo));
    const spendBase = isCorporate ? between(15_000, 60_000) : profile < 0.2 ? between(1_200, 3_500) : between(500, 2_200);

    const dates: Date[] = [];
    for (let v = 0; v < visitCount; v++) {
      const span = Math.max(0, joinedDaysAgo - lastActiveDaysAgo);
      const daysAgo = v === 0 ? lastActiveDaysAgo : lastActiveDaysAgo + between(0, span);
      dates.push(new Date(now.getTime() - daysAgo * DAY - between(0, 8) * 3_600_000));
    }
    dates.sort((a, b) => a.getTime() - b.getTime());

    for (const [v, occurredAt] of dates.entries()) {
      const b = rand() < 0.8 ? branch : other;
      const net = Math.round(spendBase * (0.6 + rand() * 0.9)) * 100;
      const [tx] = await db
        .insert(s.transactions)
        .values({
          customerId: c.id,
          branchId: b.id,
          billNo: `DEMO-${b.code.slice(0, 1)}-${c.id}-${v + 1}`,
          source: "manual",
          netAmountSatang: net,
          guests: between(1, isCorporate ? 30 : 6),
          occurredAt,
          createdById: staffBy(b.id).id,
          createdAt: occurredAt,
        })
        .returning();
      const pts = pointsForBill(net, memberTier);
      if (pts > 0)
        await db.insert(s.pointsLedger).values({
          customerId: c.id, type: "earn", points: pts, reason: `บิล ${tx.billNo}`,
          transactionId: tx.id, branchId: b.id, createdById: staffBy(b.id).id, createdAt: occurredAt,
        });
    }

    await db.insert(s.memberships).values({ customerId: c.id, tierId: memberTier.id, joinedAt, tierChangedAt: joinedAt });
  }

  // Assign tiers from real 12-month spending of the generated bills.
  const res = await client.query<{ customer_id: number; spend: string }>(
    `select customer_id, coalesce(sum(net_amount_satang),0) as spend from transactions
     where occurred_at >= now() - interval '730 days' group by customer_id`,
  );
  for (const row of res.rows) {
    const tier = pickTier(tiers, Number(row.spend));
    if (tier.id !== memberTier.id)
      await db.update(s.memberships).set({ tierId: tier.id }).where(eq(s.memberships.customerId, row.customer_id));
  }

  // Some members already redeemed a reward at the counter (synthetic).
  const balances = await client.query<{ customer_id: number; balance: number }>(
    "select customer_id, sum(points)::int as balance from points_ledger group by customer_id having sum(points) >= 100",
  );
  for (const b of balances.rows) {
    if (rand() > 0.35) continue;
    const affordable = rewardRows.filter((r) => r.pointsCost <= b.balance);
    const r = pick(affordable);
    const [lastTx] = await db.select().from(s.transactions).where(eq(s.transactions.customerId, b.customer_id)).orderBy(desc(s.transactions.occurredAt)).limit(1);
    await db.insert(s.pointsLedger).values({
      customerId: b.customer_id, type: "redeem", points: -r.pointsCost, reason: `แลก ${r.name}`,
      branchId: lastTx?.branchId, createdById: lastTx ? staffBy(lastTx.branchId).id : null,
      createdAt: lastTx ? new Date(lastTx.occurredAt.getTime() + 60_000) : now,
    });
  }

  // Seed demo campaigns, sample coupons, and a pending point adjustment request.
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

  const sampleCusts = await db.select({ id: s.customers.id }).from(s.customers).limit(12);
  if (sampleCusts.length > 0) {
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

    // Seed CRM-05 Reservations, CRM-06 Catering & Corporate, CRM-08 Feedback, CRM-09 Automation Rules
    await db.insert(s.reservations).values([
      {
        customerId: sampleCusts[0].id,
        branchId: garden.id,
        guestName: "คุณสมชาย ใจดี",
        phone: "0900011111",
        partySize: 4,
        reservedFor: new Date(now.getTime() + 4 * 3_600_000),
        status: "confirmed",
        source: "line",
        note: "ขอโต๊ะโซนสวน",
        createdById: sup.id,
      },
      {
        customerId: sampleCusts[1]?.id ?? null,
        branchId: ratcha.id,
        guestName: "คุณปิยะดา สุขสันต์",
        phone: "0900022222",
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
        customerId: sampleCusts[2]?.id ?? null,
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

    // Seed Customer Tags, Notes, and Integration Events (Spec v1.0 Governance & Customer Profile)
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
        summary: "คุณสมชาย ใจดี · 4 ท่าน @ GARDEN",
      },
      {
        source: "line",
        eventType: "line.follow",
        externalId: "demo-webhook-001",
        status: "mock",
        summary: "LINE follow event received (Dev Mock: no outbound reply)",
      },
    ]);
  }

  await db.insert(s.auditLogs).values({
    action: "system.seed", entity: "database", details: { customers: N, note: "Synthetic demo data" },
  });

  const counts = await client.query<{ c: number; t: number }>(
    "select (select count(*) from customers)::int as c, (select count(*) from transactions)::int as t",
  );
  console.log(`✓ Demo database ready at ${DATA_DIR}:`, counts.rows[0]);
  await client.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
