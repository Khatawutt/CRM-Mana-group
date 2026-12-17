import type { EventLeadStatus, EventType, FeedbackCategory, FeedbackStatus, ReservationStatus } from "../db/schema";

export const RESERVATION_STATUS_LABEL: Record<ReservationStatus, string> = {
  pending: "รอยืนยัน",
  confirmed: "ยืนยันแล้ว",
  seated: "เข้าโต๊ะแล้ว",
  completed: "เสร็จสิ้น",
  cancelled: "ยกเลิก",
  no_show: "ไม่มาตามนัด",
};

export const EVENT_TYPE_LABEL: Record<EventType, string> = {
  catering: "Catering นอกสถานที่",
  lunch_box: "Corporate Lunch Box",
  private_event: "Private Event / เหมาห้อง",
  corporate_meeting: "ประชุมองค์กร",
};

export const EVENT_STATUS_LABEL: Record<EventLeadStatus, string> = {
  new: "ลูกค้าติดต่อใหม่",
  quoted: "ส่งใบเสนอราคาแล้ว",
  negotiating: "กำลังเจรจา",
  won: "ปิดการขายได้ (Won)",
  lost: "ไม่ปิดการขาย (Lost)",
};

export const FEEDBACK_CATEGORY_LABEL: Record<FeedbackCategory, string> = {
  food: "อาหารและเครื่องดื่ม",
  service: "การบริการ",
  ambience: "บรรยากาศร้าน",
  other: "อื่นๆ",
};

export const FEEDBACK_STATUS_LABEL: Record<FeedbackStatus, string> = {
  open: "รอตรวจสอบ",
  in_progress: "กำลังติดตาม",
  resolved: "แก้ไขแล้ว",
};

/** Default 8 marketing automation rules from System Specification v1.0 (all OFF by default). */
export const DEFAULT_AUTOMATION_RULES = [
  { key: "new_member", name: "Welcome Message", triggerEvent: "New Member (สมัครสมาชิกใหม่)", actionText: "ส่งข้อความต้อนรับสมาชิกใหม่พร้อมแนะนำสิทธิพิเศษ MANA" },
  { key: "birthday", name: "Birthday Privilege", triggerEvent: "Birthday (ใกล้ถึงวันเกิด)", actionText: "ส่งคูปองของขวัญวันเกิดให้สมาชิกที่ยินยอมรับข่าวสาร" },
  { key: "inactive_30d", name: "Return Visit Campaign", triggerEvent: "Inactive 30 Days (ไม่กลับมา 30 วัน)", actionText: "ส่งข้อความชวนกลับมาทานที่ MANA พร้อมเมนูแนะนำ" },
  { key: "inactive_60d", name: "Customer Recovery", triggerEvent: "Inactive 60 Days (ไม่กลับมา 60 วัน)", actionText: "ส่งแคมเปญดึงลูกค้ากลับมา (Welcome Back Coupon)" },
  { key: "tier_upgrade", name: "Membership Upgrade", triggerEvent: "Membership Upgrade (ถึงเกณฑ์ยอดใช้จ่าย)", actionText: "แจ้งเตือนสมาชิกเมื่ออัปเกรดระดับเป็น OLIVE หรือ SAGE" },
  { key: "low_rating", name: "Low Rating Alert", triggerEvent: "Low Rating (ลูกค้าให้คะแนน ≤ 3 ดาว)", actionText: "แจ้งเตือน BOM และ Supervisor สาขาทันทีเพื่อติดตามแก้ไข" },
  { key: "event_anniversary", name: "Event Anniversary", triggerEvent: "Event Anniversary (ครบรอบงานจัดเลี้ยง)", actionText: "เสนอแพ็กเกจ Catering / Private Event สำหรับงานครั้งถัดไป" },
  { key: "quotation_followup", name: "Quotation Follow-up", triggerEvent: "Quotation Follow-up (ส่งใบเสนอราคาแล้วเกิน 3 วัน)", actionText: "แจ้งเตือนทีมขายให้ติดตามใบเสนอราคาลูกค้าองค์กร" },
] as const;

/** Spec v1.0 §11: Catering Win Rate = Won ÷ (Won + Lost). Null when no closed leads yet. */
export function cateringWinRate(won: number, lost: number): number | null {
  const closed = won + lost;
  return closed > 0 ? won / closed : null;
}

/** Spec v1.0 §11: Redemption Rate = Used ÷ Issued. Null when nothing issued. */
export function redemptionRate(used: number, issued: number): number | null {
  return issued > 0 ? used / issued : null;
}

/** Spec v1.0 §11: Campaign Conversion = Converted recipients ÷ Total recipients. */
export function campaignConversionRate(converted: number, recipients: number): number | null {
  return recipients > 0 ? converted / recipients : null;
}

/** Average Customer Lifetime Value (satang) across active spending members. */
export function averageClvSatang(totalMemberRevenueSatang: number, payingMembers: number): number {
  return payingMembers > 0 ? Math.round(totalMemberRevenueSatang / payingMembers) : 0;
}
