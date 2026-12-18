# MANA Smart CRM — Development (System Specification v1.0 Complete)

ระบบ CRM กลางของ MANA Group (MANA Garden + MANA Ratchayothin) ตาม System Specification v1.0 แนวทาง C
**Development only · ข้อมูลจำลองทั้งหมด · ไม่เชื่อม Production / POS / LINE และไม่ส่งข้อความถึงลูกค้า**

## เริ่มใช้งานบนเครื่อง

```powershell
npm install
npm run db:reset   # สร้างฐานข้อมูลในเครื่อง (.data/pglite) + ข้อมูลจำลอง 320 ลูกค้า (ปิด dev server ก่อน)
npm run dev        # http://localhost:3000
```

ต้องมีไฟล์ `.env.local` ที่มี `AUTH_SECRET=...` (สร้างไว้แล้วบนเครื่องนี้ ไม่ถูก commit)

บัญชีทดลอง (รหัสผ่าน `demo1234`)

| อีเมล | บทบาท | ขอบเขต |
|---|---|---|
| owner@demo.local | Owner | ทุกสาขา |
| bom@demo.local | Brand & Operation Manager | ทุกสาขา |
| sup.garden@demo.local | Supervisor | MANA Garden |
| staff.garden@demo.local | Staff | MANA Garden |
| sup.ratcha@demo.local | Supervisor | MANA Ratchayothin |
| staff.ratcha@demo.local | Staff | MANA Ratchayothin |

## สิ่งที่มีในระบบ (Spec v1.0 — CRM-01 ถึง CRM-11 ครบทุกโมดูล)

| Module | หน้าจอ / ความสามารถ |
|---|---|
| CRM-01 Customer | สมัครสมาชิก (ตรวจเบอร์ซ้ำ รองรับ +66), ค้นหา, แก้ไข, โปรไฟล์ 360° (แท็ก `customer_tags`, บันทึกทีม `customer_notes`, ประวัติการจอง), บันทึกบิล, Export CSV (PDPA) |
| CRM-02 Membership | 3 ระดับ LAVENDER / OLIVE / SAGE (ยอดภายใน 2 ปี) · 25 บาท = 1 แต้ม · Soft-Landing Tier Review (ลดทีละไม่เกิน 1 ขั้น) · คิวอนุมัติคำขอปรับแต้ม (Supervisor → BOM) · Points Ledger · Rewards CRUD |
| Counter Redeem | หน้า `/redeem` ตัดแต้มแลกเมนู + ยกเลิกภายในวันเดียวกัน + สแกน QR ด้วยกล้อง + ใช้คูปองแคมเปญ |
| CRM-03 POS & API v1 | บันทึกบิลด้วยมือ + API Contract v1 ครบทั้ง 10 endpoints (`/api/v1/customers`, `search`, `:id`, `transactions`, `points/redeem`, `reservations`, `events/leads`, `dashboard`, `webhooks/line`) |
| CRM-04 & CRM-10 Dashboard | KPIs หลัก, Retention, Member Revenue Share, Avg CLV, Campaign Conversion, Redemption Rate, Catering Win Rate, Customer Satisfaction, ยอดตามสาขา, Segment, At-Risk, Export CSV |
| CRM-05 Reservations | หน้า `/reservations` จองโต๊ะ ผูกสมาชิกอัตโนมัติ เตือนแพ้อาหาร ประวัติการจองใน Customer 360 และ Member App |
| CRM-06 Catering & Events | หน้า `/catering` จัดการบัญชีลูกค้าองค์กร (`corporate_accounts`) และ Pipeline งานจัดเลี้ยง (`event_leads`) พร้อมคำนวณ Catering Win Rate |
| CRM-07 Campaigns & Coupons | หน้า `/campaigns` สร้างแคมเปญ (Birthday / At-Risk / VIP / General), แจกคูปองเฉพาะลูกค้าที่ยินยอม PDPA, แสดงใน Member App |
| CRM-08 Customer Feedback | หน้า `/feedback` รับคะแนนบริการ 1–5 ดาวจาก Member App, ไฮไลต์คะแนนต่ำ (≤ 3 ดาว) พร้อมติดตามและปิดเคส |
| CRM-09 Automation (Mock) | หน้า `/automation` กฎอัตโนมัติ 8 ข้อ (เริ่มต้นปิดทั้งหมด), จำลองการส่ง Mock Mode เคารพ PDPA พร้อม Mock Delivery Log (ไม่ส่งถึงลูกค้าจริง) |
| CRM-11 Admin & Governance | สิทธิ์ 4 ระดับตรวจฝั่ง Server · หน้า `/users` จัดการบัญชีพนักงาน · หน้า `/audit` ดู Audit Log และ Integration Events (`integration_events`) · ความยินยอม PDPA |

## Production Deployment (Vercel + Neon PostgreSQL)

1. คัดลอก `.env.example` เป็น `.env.local` (หรือตั้งค่าใน Vercel Environment Variables)
2. ตั้งค่า `DATABASE_URL` ชี้ไปยัง Neon / PostgreSQL จริง และตั้ง `AUTH_SECRET`
3. รัน `npm run db:bootstrap` เพื่อสร้างตารางจาก `drizzle/` พร้อมข้อมูลตั้งต้นจริง (สาขา, ระดับสมาชิก 3 ระดับ, เมนูแลกแต้ม, กฎ Automation 8 ข้อ และบัญชี Owner เริ่มต้นเมื่อตั้ง `BOOTSTRAP_ADMIN_EMAIL` + `BOOTSTRAP_ADMIN_PASSWORD` — ไม่มีข้อมูลลูกค้าจำลอง)
   - ตรวจสอบการเชื่อมต่อฐานข้อมูลได้ที่ `GET /api/health`
4. (ทางเลือก) ตั้งค่า `POS_API_KEY` สำหรับ `POST /api/v1/pos/transactions` และ `LINE_CHANNEL_ID` / `LINE_CHANNEL_SECRET` สำหรับ LINE Login / LIFF
5. หากไม่ตั้ง `DATABASE_URL` ระบบจะใช้ PGlite ในเครื่อง (`.data/pglite`) อัตโนมัติสำหรับการพัฒนา

กฎสำคัญ
- ค่าระดับสมาชิก อัตราแต้ม และเมนูแลกแต้มตั้งต้นตามโปสเตอร์ (`src/lib/membership.ts`) แก้ได้ที่หน้า Membership
- เกณฑ์ Segment (RFM-lite) อยู่ที่ `src/lib/segments.ts` ต้องปรับจากข้อมูลจริงก่อน Go-live
- Staff เห็นเบอร์แบบปิดบางส่วน ไม่เห็นยอดใช้จ่าย และต้องค้นหาอย่างน้อย 3 ตัวอักษร
- ข้อมูลแพ้อาหารแสดงเพื่อความปลอดภัยในการบริการ ไม่ใช้เพื่อการตลาด

## แอปสำหรับลูกค้า (Member App)

เปิดที่ `/member` (ออกแบบสำหรับมือถือ ติดตั้งเป็น PWA ได้)

| หน้า | เนื้อหา |
|---|---|
| `/member/login` | เข้าสู่ระบบด้วยเบอร์โทร + OTP จำลอง (`123456` ไม่ส่ง SMS จริง) |
| `/member/register?branch=GARDEN` | สมัครสมาชิกเอง (ใช้กับ QR ที่หน้าร้านแต่ละสาขา) พร้อมความยินยอม PDPA |
| `/member` | บัตรสมาชิกดิจิทัลตามระดับ + QR รหัสสมาชิกให้พนักงานสแกน + แต้ม + ระยะถึงระดับถัดไป |
| `/member/privileges` | เมนูแลกแต้ม 5 รายการ บอกว่าแลกได้หรือขาดอีกกี่แต้ม + ระดับสมาชิก |
| `/member/history` | ประวัติการใช้บริการ รายการแต้มสะสม และประวัติการจองโต๊ะ |
| `/member/profile` | แก้ข้อมูลเพิ่มเติม ส่งคะแนนประเมิน/ข้อเสนอแนะ (Feedback) เปิด/ปิดรับข่าวสาร ออกจากระบบ |

เวอร์ชันจริงจะเข้าสู่ระบบผ่าน LINE Login / LIFF (Phase 3) และการตัดแต้มแลกเมนูทำที่หน้าร้าน (Phase 2)

## เทคโนโลยี

Next.js 16 (App Router) · TypeScript · Tailwind CSS 4 · Drizzle ORM · PostgreSQL (PGlite ในเครื่อง) · Auth.js v5 · Zod · Vitest

ฐานข้อมูลตอนนี้ใช้ PGlite (PostgreSQL ในเครื่อง) เพื่อไม่ต้องสร้าง Cloud ใด ๆ
เมื่อได้รับอนุมัติให้สร้าง Neon (`mana-crm-development`) จะเปลี่ยนแค่ `src/db/index.ts` เป็น driver ของ Neon โดยใช้ schema และ migration (`drizzle/`) เดิม

## คำสั่ง

| คำสั่ง | ใช้ทำอะไร |
|---|---|
| `npm run dev` | เปิดระบบบนเครื่อง |
| `npm run db:reset` | ล้างและสร้างข้อมูลจำลองใหม่ (ปิด dev server ก่อน) |
| `npm run db:generate` | สร้าง migration หลังแก้ `src/db/schema.ts` |
| `npm run user:create` | สร้างบัญชีพนักงาน เช่น `npm run user:create -- --name "ชื่อ-นามสกุล" --email user@example.com --password xxxxxxxx --role bom` |
| `npm test` | Unit test กฎ Membership / Segment / สิทธิ์ / เบอร์โทร |
| `npm run typecheck` · `npm run lint` | ตรวจโค้ด |
