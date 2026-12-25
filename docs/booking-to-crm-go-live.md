# เปิดท่อ ระบบจอง → CRM → หน้าจอครัว (KDS)

> สถานะ ณ 21 ธ.ค. 2026 · ทุกอย่างด้านล่าง **ยังไม่ได้ทำบนระบบจริง** (โค้ดพร้อมและทดสอบแล้ว รอเจ้าของระบบอนุมัติทีละขั้น)

## ภาพรวม

```
ลูกค้าจอง (mana-booking.vercel.app)
   └→ Apps Script (Ratchayothin + Garden ใช้โปรเจกต์เดียวกัน)
        ├→ ชีต Master Database + LINE แจ้งทีม       ← ทำงานอยู่แล้ว
        ├→ POST /api/v1/reservations (ทุกการจอง)    → CRM หน้า /reservations
        └→ POST /api/v1/events (เฉพาะที่สั่งอาหาร)  → CRM หน้า /kds
```

| ที่ | Branch / commit | สิ่งที่เปลี่ยน |
|---|---|---|
| CRM-Mana-group | `claude/sharp-darwin-3uqh47` (`163b8b1`) | KDS นับเวลาของ Pre-order จาก **วัน/รอบที่ลูกค้ามา** ไม่ใช่เวลาที่กดจอง + นับ "นัดล่วงหน้า" แยกจาก "ออเดอร์ค้าง" |
| mana-booking | `claude/crm-booking-sync` (`2b6329d`) | ตัวส่งข้อมูล: คีย์แยกสาขา, retry, ตัดข้อความให้พอดี schema, ไม่สร้างซ้ำ, ฟังก์ชัน backfill |

สถานะที่ตรวจเจอ: Production `mana-smart-crm` อยู่ที่ `af60257` (ตรวจซ้ำ 25 ธ.ค. 2026) · Dev preview อยู่ที่ `5e9426d` และ `163b8b1` (READY)

## ข้อควรรู้ก่อนเริ่ม

1. **ใช้โดเมนหลักเท่านั้น** (`mana-smart-crm.vercel.app`) ห้ามชี้ Apps Script ไปที่ลิงก์ Preview — ทั้งสองโปรเจกต์เปิด Vercel SSO Protection ไว้ ลิงก์ Preview จะตอบ 401
2. **คีย์ต้องเป็นของคุณเอง** สร้างด้วย `openssl rand -base64 32` (2 ค่า: Ratchayothin, Garden) แล้ววางใน Vercel กับ Apps Script เท่านั้น — อย่าส่งในแชทหรือ commit ลง repo
3. **ฐานข้อมูลปลายทางต้องมี migration 0004–0006** (ตาราง `kds_queue_events` และคอลัมน์ `reservations.external_code`) ถ้าไม่แน่ใจให้รัน `npm run db:migrate` กับ `DATABASE_URL` นั้นก่อน (Drizzle ข้ามชุดที่เคยรันแล้วตามตารางประวัติ; ถ้าขึ้น error `already exists` ให้หยุดและแจ้งก่อน อย่าลบตาราง)
4. **ยืนยันก่อนว่า DB ของ Dev แยกจาก Production** ถ้าไม่แยก ให้ข้ามเฟส 1 ไปทดสอบด้วยการจอง TEST บน Production ในเฟส 2

## เฟส 1 · ทดสอบบน Dev (ไม่กระทบหน้าร้าน)

| # | ทำอะไร | ใครทำ | ผ่านเมื่อ |
|---|---|---|---|
| 1 | สร้างคีย์ 2 ค่า (ดูข้อ 2) | คุณ | — |
| 2 | Vercel → `mana-smart-crm-dev` → Env: เพิ่ม `INTEGRATION_API_KEY_RATCHAYOTHIN`, `INTEGRATION_API_KEY_GARDEN` (Sensitive) | คุณ | — |
| 3 | Deploy `claude/sharp-darwin-3uqh47` เป็น Production ของโปรเจกต์ Dev | คุณ อนุมัติ / ให้ Claude ทำ | `mana-smart-crm-dev.vercel.app/kds` เปิดได้ |
| 4 | Apps Script: วาง `BookingEmitter.gs` + แก้ `WebApp.gs` 1 บรรทัด (ดู diff ใน mana-booking) | คุณ | บันทึกได้ ไม่มี error |
| 5 | Script Properties: `HUB_BASE_URL=https://mana-smart-crm-dev.vercel.app`, `HUB_INTEGRATION_KEY_RATCHAYOTHIN`, `HUB_INTEGRATION_KEY_GARDEN` (ยังไม่ตั้ง `HUB_EMITTER_ENABLED`) | คุณ | — |
| 6 | รัน `crmSetupCheck()` | คุณ | ทั้ง 2 route ขึ้น `HTTP 400 (OK: route is live)` |
| 7 | รัน `crmBackfillPreview()` | คุณ | Log แสดงรายการจองที่จะส่ง (ต้องมี `RT-261221-001`) |
| 8 | ตั้ง `HUB_EMITTER_ENABLED=true` แล้วจอง **TEST** 1 รายการ (Ratchayothin, วันที่ +20 วัน, มี Pre-order) | คุณ | เห็นที่ Dev `/reservations` และ `/kds` ป้าย "⏰ dd/mm 11:00" **ไม่ขึ้นสีแดง** |
| 9 | ยกเลิกการจอง TEST ที่ `/reservations` | คุณ | ตั๋วบน KDS หายเอง |

## เฟส 2 · ขึ้น Production

| # | ทำอะไร | ผ่านเมื่อ |
|---|---|---|
| 1 | Vercel → `mana-smart-crm` → Env: ตั้ง `INTEGRATION_API_KEY_RATCHAYOTHIN`, `INTEGRATION_API_KEY_GARDEN` (ค่าใหม่ แยกจาก Dev) แล้ว Deploy โค้ดล่าสุด | `/kds` Production เปิดได้ ตัวเลขนัดล่วงหน้าแสดงถูก |
| 2 | Apps Script: เปลี่ยน `HUB_BASE_URL=https://mana-smart-crm.vercel.app` และใส่คีย์ Production | `crmSetupCheck()` ขึ้น OK ทั้ง 2 route |
| 3 | `crmBackfillPreview()` → `crmBackfillRatchayothin()` → `crmBackfillGarden()` | `RT-261221-001` ขึ้นที่ `/reservations`; ถ้ามี Pre-order ขึ้น `/kds` เป็น "⏰ พรุ่งนี้ 11:00" |
| 4 | จอง TEST 1 รายการบน Production แล้วยกเลิก | ผ่านแบบเดียวกับเฟส 1 ข้อ 8–9 |
| 5 | Apps Script → Triggers → เพิ่ม `crmBackfillAll` แบบ Time-driven รายวัน ~06:00 | ตาข่ายนิรภัย: ถ้า CRM ล่มชั่วคราว การจองที่ตกหล่นจะถูกส่งซ้ำ (ไม่ซ้ำรายการ) |

## ปิดฉุกเฉิน / ย้อนกลับ

| สถานการณ์ | ทำอะไร | ผลต่อหน้าร้าน |
|---|---|---|
| ข้อมูลเข้า CRM ผิด/ท่วม | Apps Script → Script Properties → `HUB_EMITTER_ENABLED` = `false` (มีผลทันที) | ลูกค้าจองได้ตามปกติ ชีต+LINE ไม่เปลี่ยน |
| หน้า KDS มีปัญหาหลัง deploy | Vercel → Deployments → Rollback เป็น `af60257` (เวอร์ชันก่อน deploy ชุดนี้ ณ 25 ธ.ค.) | ไม่กระทบระบบจอง |

## ข้อจำกัดที่ต้องรู้ (ใส่ใน SOP หน้าร้าน)

- **ยกเลิกการจองในชีตอย่างเดียว CRM ไม่รู้** → ให้ Supervisor กดยกเลิกที่ CRM `/reservations` (ระบบจะยกเลิกตั๋วบน KDS ให้อัตโนมัติ)
- KDS แสดงเฉพาะการจองที่สั่งอาหารล่วงหน้า · การจองแค่โต๊ะอยู่ที่ `/reservations`
- Backfill ส่งเฉพาะแถวที่บันทึกโดยเว็บ (`Web`) ที่วันที่ ≥ วันนี้ — แถวจาก Google Form เดิมไม่ถูกส่ง
- สถานะมัดจำที่ส่งเข้า CRM มี 2 ค่า: `pending_verify` (มียอดโอน) / `none` — ยืนยันสลิปแล้วให้ปรับที่ CRM

## ตรวจโค้ดที่ทำไปแล้ว

- CRM: lint, typecheck, `next build` ผ่าน · เทสต์ 70 ข้อ (ใหม่ 12 ข้อ: เวลา Bangkok, นัดล่วงหน้า, ใกล้เที่ยงคืน)
- ตัวส่ง: `node --test tools/test_emitter.js` 22 ข้อผ่าน (รวมตรวจโครงสร้างแถวชีตกับ `webBuildRow_` จริง และส่งซ้ำแล้ว payload เหมือนเดิมทุกไบต์)
- Payload จริงของทั้ง 2 สาขา (ข้อความยาวสุด/เมนู 120 บรรทัด) ผ่าน schema ของ CRM ตัวจริง
- **ยังไม่ได้ทดสอบ:** การเรียก Apps Script จริงและคีย์จริง — ตรวจได้เฉพาะในเฟส 1/2
