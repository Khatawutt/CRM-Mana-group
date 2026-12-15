# MANA Smart CRM — Development (Phase 1: Core CRM)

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
| bom@demo.local | BOM | ทุกสาขา |
| sup.garden@demo.local | Supervisor | MANA Garden |
| staff.garden@demo.local | Staff | MANA Garden |
| staff.ratcha@demo.local | Staff | MANA Ratchayothin |

## สิ่งที่มีใน Phase 1

| Module | หน้าจอ / ความสามารถ |
|---|---|
| CRM-01 Customer | สมัครสมาชิก (ตรวจเบอร์ซ้ำ รองรับ +66) ค้นหา แก้ไข โปรไฟล์ ประวัติ บันทึกการใช้บริการ |
| CRM-02 Membership | ตามโปสเตอร์ MANA Membership: 3 ระดับ LAVENDER / OLIVE / SAGE (ยอดภายใน 2 ปี) · 25 บาท = 1 แต้ม · เมนูแลกแต้ม 5 รายการ · BOM ปรับค่าได้ · Points Ledger |
| CRM-03 (manual) | บันทึกบิลด้วยมือ กันบันทึกบิลซ้ำต่อสาขา (รอเชื่อม POS ใน Phase 3) |
| CRM-04 Dashboard | Total Members, New Customers, Repeat Rate, Avg Spending, VIP, Member Revenue, Retention, ยอดตามสาขา, Segment, At-Risk |
| CRM-11 Admin | สิทธิ์ 4 ระดับตรวจฝั่ง Server · Audit Log · ความยินยอม PDPA แยก Privacy Notice กับการตลาด |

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
| `/member/history` | ประวัติการใช้บริการและรายการแต้ม |
| `/member/profile` | แก้ข้อมูลเพิ่มเติม เปิด/ปิดรับข่าวสาร ออกจากระบบ |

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
| `npm test` | Unit test กฎ Membership / Segment / สิทธิ์ / เบอร์โทร |
| `npm run typecheck` · `npm run lint` | ตรวจโค้ด |
