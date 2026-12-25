// MANA CRM Points Campaign Launch configuration (pure module — safe for server, client, scripts, and tests).
// Testing phase runs before 1 Jan 2570 (2027-01-01 00:00:00+07:00).
// On launch, all test-phase points reset to 0 via append-only ledger adjustments, and real MANA CRM points begin.

export const POINTS_CAMPAIGN_KEY = "mana-crm-launch-2027-01-01";

/** Exact campaign launch instant: 1 January 2570 (2027) at 00:00:00 Asia/Bangkok (+07:00). */
export const POINTS_CAMPAIGN_START_ISO = "2027-01-01T00:00:00+07:00";
export const POINTS_CAMPAIGN_START_DATE = new Date(POINTS_CAMPAIGN_START_ISO);
export const POINTS_CAMPAIGN_START_DAY = "2027-01-01";

/** Thai display labels for 1 Jan 2570 (BE 2570 = CE 2027). */
export const POINTS_CAMPAIGN_START_THAI_SHORT = "1/1/2570";
export const POINTS_CAMPAIGN_START_THAI_LABEL = "1 ม.ค. 2570";
export const POINTS_CAMPAIGN_START_THAI_FULL = "1 มกราคม 2570";

/** Extended default poster reward validity through the launch year (31 Dec 2570 / 2027-12-31). */
export const POINTS_CAMPAIGN_REWARDS_VALID_UNTIL = "2027-12-31";
export const LEGACY_REWARDS_VALID_UNTIL = "2026-12-31";
export const DEFAULT_POSTER_REWARD_CODES = ["R100", "R200", "R300", "R400", "R500"] as const;

export const POINTS_RESET_LEDGER_REASON =
  "รีเซ็ตแต้มช่วงทดสอบเป็น 0 เริ่มแคมเปญจริง MANA CRM (1/1/2570)";
export const POINTS_MANUAL_RESET_LEDGER_REASON =
  "รีเซ็ตแต้มช่วงทดสอบเป็น 0 โดย BOM (เตรียมเริ่มแคมเปญจริง MANA CRM 1/1/2570)";
export const POINTS_RESET_REQUEST_NOTE =
  "ยกเลิกอัตโนมัติจากการรีเซ็ตแต้มช่วงทดสอบเพื่อเริ่มแคมเปญจริง MANA CRM (1/1/2570)";

const BANGKOK_OFFSET_MS = 7 * 3_600_000;
const DAY_MS = 86_400_000;

/** Returns true while the points system is still in the pre-launch testing phase (before 1/1/2570 00:00 BKK). */
export function isPointsTestPhase(now = new Date()): boolean {
  return now.getTime() < POINTS_CAMPAIGN_START_DATE.getTime();
}

/** Calendar days remaining until 1/1/2570 in Asia/Bangkok timezone (0 once launched). */
export function daysUntilCampaignLaunch(now = new Date()): number {
  if (!isPointsTestPhase(now)) return 0;
  const todayBkk = new Date(now.getTime() + BANGKOK_OFFSET_MS).toISOString().slice(0, 10);
  const todayStart = Date.parse(`${todayBkk}T00:00:00Z`);
  const launchStart = Date.parse(`${POINTS_CAMPAIGN_START_DAY}T00:00:00Z`);
  return Math.max(0, Math.round((launchStart - todayStart) / DAY_MS));
}

export type PointsCampaignNotice = {
  isTesting: true;
  daysRemaining: number;
  launchDateShort: string;
  launchDateLabel: string;
  launchDateFull: string;
  stripText: string;
  headline: string;
  memberBody: string;
  staffBody: string;
  lineNotice: string;
};

/** Returns notice copy during the testing phase, or null once the real campaign starts on 1/1/2570. */
export function getPointsCampaignNotice(now = new Date()): PointsCampaignNotice | null {
  if (!isPointsTestPhase(now)) return null;
  const daysRemaining = daysUntilCampaignLaunch(now);
  return {
    isTesting: true,
    daysRemaining,
    launchDateShort: POINTS_CAMPAIGN_START_THAI_SHORT,
    launchDateLabel: POINTS_CAMPAIGN_START_THAI_LABEL,
    launchDateFull: POINTS_CAMPAIGN_START_THAI_FULL,
    stripText: `ระบบสะสมแต้มอยู่ในช่วงทดสอบ · รีเซ็ตแต้มเป็น 0 ทั้งหมด และเริ่มสะสมจริง MANA CRM วันที่ ${POINTS_CAMPAIGN_START_THAI_SHORT}`,
    headline: "ระบบสะสมแต้มอยู่ในช่วงทดสอบ",
    memberBody: `ขณะนี้ระบบการสะสมแต้มอยู่ระหว่างการทดสอบ ท่านสามารถทดลองสะสมและแลกแต้มได้ตามปกติ โดยแต้มทั้งหมดจะถูกรีเซ็ตเป็น 0 และเริ่มแคมเปญสะสมแต้มจริง MANA CRM ในวันที่ ${POINTS_CAMPAIGN_START_THAI_FULL} (${POINTS_CAMPAIGN_START_THAI_SHORT})`,
    staffBody: `ขณะนี้อยู่ในช่วงทดสอบระบบสะสมแต้ม (ยังบันทึกบิล สะสม และแลกแต้มเพื่อทดสอบได้ตามปกติ) ระบบจะรีเซ็ตแต้มสมาชิกทุกคนเป็น 0 ทั้งหมดโดยอัตโนมัติเวลา 00:00 น. วันที่ ${POINTS_CAMPAIGN_START_THAI_FULL} (${POINTS_CAMPAIGN_START_THAI_SHORT}) เพื่อเริ่มแคมเปญจริง MANA CRM`,
    lineNotice: `หมายเหตุ: ระบบสะสมแต้มอยู่ในช่วงทดสอบ แต้มจะรีเซ็ตเป็น 0 ทั้งหมด และเริ่มสะสมแต้มจริง MANA CRM วันที่ ${POINTS_CAMPAIGN_START_THAI_SHORT}`,
  };
}
