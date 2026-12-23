# เปิดท่อ ระบบจอง → CRM → หน้าจอครัว (KDS)

> สถานะ ณ 23 ธ.ค. 2026 · การส่งข้อมูลจาก Apps Script เข้า CRM **ยังไม่ได้เปิดบนระบบจริง** (โค้ดพร้อมและทดสอบแล้ว รอเจ้าของระบบอนุมัติทีละขั้น)

## ภาพรวม

```
ลูกค้าจอง (mana-booking.vercel.app)
   └→ Apps Script (Ratchayothin + Garden ใช้โปรเจกต์เดียวกัน)
        ├→ ชีต Master Database + LINE แจ้งทีม       ← ทำงานอยู่แล้ว
        ├→ POST /api/v1/reservations (ทุกการจอง)    → CRM หน้า /reservations
        ├→ POST /api/v1/events (Garden ที่สั่งอาหาร) → CRM หน้า /kds
        └→ KDS Sheets เดิม (Ratchayothin)          → CRM หน้า /kds  ← ทำงานอยู่แล้ว
```

Ratchayothin เข้าหน้า /kds ผ่าน KDS Sheets อยู่แล้ว ตัวส่งจึง **ไม่** ส่ง `/api/v1/events` ของสาขานี้ ไม่อย่างนั้นครัวจะเห็นออเดอร์เดียวกัน 2 ใบ (ปรับได้ที่ Script Property `HUB_TICKET_BRANCHES` ค่าเริ่มต้น `GARDEN`)

| ที่ | Branch / commit | สิ่งที่เปลี่ยน |
|---|---|---|
| CRM-Mana-group | `claude/project-thread-uso2yw` | โค้ด production ปัจจุบัน (`24c552d`) + KDS นับเวลาของ Pre-order จาก **วัน/รอบที่ลูกค้ามา** ไม่ใช่เวลาที่กดจอง + นับ "นัดล่วงหน้า" แยกจาก "ออเดอร์ค้าง" |
| mana-booking | `claude/project-thread-uso2yw` | `WebApp.gs` รุ่นล่าสุด (23 ธ.ค.) + ตัวส่งข้อมูล: คีย์แยกสาขา, retry, ตัดข้อความให้พอดี schema, ไม่สร้างซ้ำ, backfill ที่อ่านชีต 25 คอลัมน์ |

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
| 3 | Deploy `claude/project-thread-uso2yw` เป็น Production ของโปรเจกต์ Dev | คุณ อนุมัติ / ให้ Claude ทำ | `mana-smart-crm-dev.vercel.app/kds` เปิดได้ |
| 4 | Apps Script: เก็บสำเนา `WebApp.gs` ตัวที่ใช้อยู่ไว้ก่อน แล้ววาง `BookingEmitter.gs` + `WebApp.gs` จาก mana-booking จากนั้นรัน `webMigrateGardenUpcoming()` หนึ่งครั้ง, Deploy เวอร์ชันใหม่ และปิด Google Form เดิมของ Garden | คุณ | การจอง Garden ที่ยังไม่ถึงวันอยู่ในแท็บ `Master Database` รวม |
| 5 | Script Properties: `HUB_BASE_URL=https://mana-smart-crm-dev.vercel.app`, `HUB_INTEGRATION_KEY_RATCHAYOTHIN`, `HUB_INTEGRATION_KEY_GARDEN` (ยังไม่ตั้ง `HUB_EMITTER_ENABLED`) | คุณ | — |
| 6 | รัน `crmSetupCheck()` | คุณ | ทั้ง 2 route ขึ้น `HTTP 400 (OK: route is live)` |
| 7 | รัน `crmBackfillPreview()` | คุณ | Log แสดงรายการจองที่จะส่ง (เฉพาะการจองตั้งแต่วันนี้ไป) |
| 8 | ตั้ง `HUB_EMITTER_ENABLED=true` แล้วจอง **TEST** 1 รายการ (Garden, วันที่ +20 วัน, มี Pre-order) | คุณ | เห็นที่ Dev `/reservations` และ `/kds` ป้าย "⏰ dd/mm 17:00" **ไม่ขึ้นสีแดง** |
| 9 | ยกเลิกการจอง TEST ที่ `/reservations` | คุณ | ตั๋วบน KDS หายเอง |

## เฟส 2 · ขึ้น Production

| # | ทำอะไร | ผ่านเมื่อ |
|---|---|---|
| 1 | Vercel → `mana-smart-crm` → Env: ตั้ง `INTEGRATION_API_KEY_RATCHAYOTHIN`, `INTEGRATION_API_KEY_GARDEN` (ค่าใหม่ แยกจาก Dev) แล้ว Deploy โค้ดล่าสุด | `/kds` Production เปิดได้ ตัวเลขนัดล่วงหน้าแสดงถูก |
| 2 | Apps Script: เปลี่ยน `HUB_BASE_URL=https://mana-smart-crm.vercel.app` และใส่คีย์ Production | `crmSetupCheck()` ขึ้น OK ทั้ง 2 route |
| 3 | `crmBackfillPreview()` → `crmBackfillRatchayothin()` → `crmBackfillGarden()` | การจองที่ยังไม่ถึงวันขึ้นที่ `/reservations`; Pre-order ของ Garden ขึ้น `/kds` เป็น "⏰ วันที่ เวลา" |
| 4 | จอง TEST 1 รายการบน Production แล้วยกเลิก | ผ่านแบบเดียวกับเฟส 1 ข้อ 8–9 |
| 5 | Apps Script → Triggers → เพิ่ม `crmBackfillAll` แบบ Time-driven รายวัน ~06:00 | ตาข่ายนิรภัย: ถ้า CRM ล่มชั่วคราว การจองที่ตกหล่นจะถูกส่งซ้ำ (ไม่ซ้ำรายการ) |

## ปิดฉุกเฉิน / ย้อนกลับ

| สถานการณ์ | ทำอะไร | ผลต่อหน้าร้าน |
|---|---|---|
| ข้อมูลเข้า CRM ผิด/ท่วม | Apps Script → Script Properties → `HUB_EMITTER_ENABLED` = `false` (มีผลทันที) | ลูกค้าจองได้ตามปกติ ชีต+LINE ไม่เปลี่ยน |
| หน้า KDS มีปัญหาหลัง deploy | Vercel → Deployments → Rollback เป็น deployment ก่อนหน้า (`24c552d`) | ไม่กระทบระบบจอง |

## ข้อจำกัดที่ต้องรู้ (ใส่ใน SOP หน้าร้าน)

- **ยกเลิกการจองในชีตอย่างเดียว CRM ไม่รู้** → ให้ Supervisor กดยกเลิกที่ CRM `/reservations` (ระบบจะยกเลิกตั๋วบน KDS ให้อัตโนมัติ)
- **กดยืนยัน/ยกเลิกคิว Ratchayothin บน KDS** อัปเดตชีตเท่านั้น สถานะใน CRM `/reservations` ต้องกดเอง
- คิวรวมของ KDS แสดงเฉพาะการจองที่สั่งอาหารล่วงหน้า · การจองแค่โต๊ะอยู่ที่ `/reservations`
- Backfill ส่งเฉพาะแถวที่บันทึกโดยเว็บ (`Web`) ที่วันที่ ≥ วันนี้ — แถวจาก Google Form เดิมไม่ถูกส่ง
- สถานะมัดจำที่ส่งเข้า CRM มี 2 ค่า: `pending_verify` (มียอดโอน) / `none` — ยืนยันสลิปแล้วให้ปรับที่ CRM

## ตรวจโค้ดที่ทำไปแล้ว

- CRM: test, lint, typecheck, `next build`
- ตัวส่ง: `node --test tools/test_emitter.js` 27 ข้อ (ใช้หัวตาราง 25 คอลัมน์ของชีตจริง และรูปแบบเก่าทั้ง 2 สาขา)
- **ยังไม่ได้ทดสอบ:** การเรียก Apps Script จริงและคีย์จริง ตรวจได้เฉพาะในเฟส 1/2
