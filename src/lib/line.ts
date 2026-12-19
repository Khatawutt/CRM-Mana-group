export type LineBranchSlug = "garden" | "ratchayothin";

export type LineBranchConfig = {
  slug: LineBranchSlug;
  branchCode: "GARDEN" | "RATCHAYOTHIN";
  branchName: string;
  basicId: string;
  channelSecret: string | undefined;
  channelAccessToken: string | undefined;
  webhookPath: string;
  secretEnvName: string;
  tokenEnvName: string;
};

export function resolveLineBranchSlug(raw: string | undefined | null): LineBranchSlug | null {
  const s = (raw ?? "").trim().toLowerCase();
  if (s === "garden" || s === "mana-garden") return "garden";
  if (s === "ratchayothin" || s === "ratcha" || s === "mana-ratchayothin") return "ratchayothin";
  return null;
}

export function getLineBranchConfig(slug: LineBranchSlug): LineBranchConfig {
  if (slug === "garden") {
    return {
      slug: "garden",
      branchCode: "GARDEN",
      branchName: "MANA Garden",
      basicId: process.env.LINE_GARDEN_BASIC_ID ?? "@087xjlha",
      channelSecret: process.env.LINE_GARDEN_CHANNEL_SECRET ?? process.env.LINE_CHANNEL_SECRET,
      channelAccessToken: process.env.LINE_GARDEN_CHANNEL_ACCESS_TOKEN ?? process.env.LINE_CHANNEL_ACCESS_TOKEN,
      webhookPath: "/api/v1/webhooks/line/garden",
      secretEnvName: "LINE_GARDEN_CHANNEL_SECRET",
      tokenEnvName: "LINE_GARDEN_CHANNEL_ACCESS_TOKEN",
    };
  }
  return {
    slug: "ratchayothin",
    branchCode: "RATCHAYOTHIN",
    branchName: "MANA Ratchayothin",
    basicId: process.env.LINE_RATCHA_BASIC_ID ?? "@887vasqt",
    channelSecret: process.env.LINE_RATCHA_CHANNEL_SECRET ?? process.env.LINE_CHANNEL_SECRET,
    channelAccessToken: process.env.LINE_RATCHA_CHANNEL_ACCESS_TOKEN ?? process.env.LINE_CHANNEL_ACCESS_TOKEN,
    webhookPath: "/api/v1/webhooks/line/ratchayothin",
    secretEnvName: "LINE_RATCHA_CHANNEL_SECRET",
    tokenEnvName: "LINE_RATCHA_CHANNEL_ACCESS_TOKEN",
  };
}

export function getAllLineBranchConfigs(): LineBranchConfig[] {
  return [getLineBranchConfig("garden"), getLineBranchConfig("ratchayothin")];
}

export function isLineBranchConnected(cfg: LineBranchConfig): boolean {
  return Boolean(cfg.channelSecret && cfg.channelAccessToken);
}

/** Extract a 10-digit Thai mobile number from a free-text LINE message if present. */
export function extractThaiPhoneFromText(text: string): string | null {
  const digits = text.replace(/[\s\-().]/g, "");
  const plus66 = digits.match(/\+66([689]\d{8})/);
  if (plus66) return `0${plus66[1]}`;
  const local = digits.match(/(0[689]\d{8})/);
  return local ? local[1] : null;
}

export function isPointInquiryText(text: string): boolean {
  return /(เช็ก|เช็ค|ดู|ตรวจ|ยอด)?\s*(แต้ม|คะแนน|สมาชิก|บัตร|คูปอง|สิทธิ์|point|points|member|coupon|tier|reward)/i.test(text);
}

/** Member summaries are allowed only when the LINE identity has already been verified and linked. */
export function hasVerifiedLineLink(storedLineId: string | null | undefined, senderLineId: string | null | undefined) {
  return Boolean(storedLineId && senderLineId && storedLineId === senderLineId);
}

/** Reply using LINE's free Reply Token API (0 message quota used). */
export async function replyLineText(replyToken: string, accessToken: string, text: string): Promise<boolean> {
  try {
    const res = await fetch("https://api.line.me/v2/bot/message/reply", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        replyToken,
        messages: [{ type: "text", text: text.slice(0, 4900) }],
      }),
    });
    if (!res.ok) {
      console.error("LINE reply API failed:", res.status, await res.text().catch(() => ""));
      return false;
    }
    return true;
  } catch (err) {
    console.error("LINE reply API error:", err);
    return false;
  }
}

/** Push message via LINE Messaging API (counts toward monthly LINE OA quota). */
export async function pushLineText(toUserId: string, accessToken: string, text: string): Promise<boolean> {
  try {
    const res = await fetch("https://api.line.me/v2/bot/message/push", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        to: toUserId,
        messages: [{ type: "text", text: text.slice(0, 4900) }],
      }),
    });
    if (!res.ok) {
      console.error("LINE push API failed:", res.status, await res.text().catch(() => ""));
      return false;
    }
    return true;
  } catch (err) {
    console.error("LINE push API error:", err);
    return false;
  }
}
