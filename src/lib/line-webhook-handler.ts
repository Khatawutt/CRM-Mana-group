import { NextResponse } from "next/server";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { coupons, customers, memberships, membershipTiers, pointsLedger } from "@/db/schema";
import { verifyApiKey, verifyLineSignature } from "@/lib/api-auth";
import { logAudit } from "@/lib/audit";
import { logIntegrationEvent } from "@/lib/integration-events";
import {
  getLineBranchConfig,
  hasVerifiedLineLink,
  isPointInquiryText,
  replyLineText,
  type LineBranchSlug,
} from "@/lib/line";
import { getPointsCampaignNotice } from "@/lib/points-campaign";
import { ensureLaunchPointsReset } from "@/lib/points-reset";

const lineWebhookSchema = z.object({
  destination: z.string().optional(),
  events: z
    .array(
      z.object({
        type: z.string(),
        replyToken: z.string().optional(),
        webhookEventId: z.string().optional(),
        timestamp: z.number().optional(),
        source: z.object({ type: z.string().optional(), userId: z.string().optional() }).optional(),
        message: z.object({ type: z.string().optional(), text: z.string().optional() }).optional(),
      }),
    )
    .default([]),
});

async function getMemberSnapshot(whereClause: ReturnType<typeof eq>) {
  await ensureLaunchPointsReset();
  const [c] = await db
    .select({
      id: customers.id,
      code: customers.code,
      firstName: customers.firstName,
      phone: customers.phone,
      lineId: customers.lineId,
    })
    .from(customers)
    .where(whereClause)
    .limit(1);
  if (!c) return null;

  const [[m], [pts], [cp]] = await Promise.all([
    db
      .select({ tierName: membershipTiers.name })
      .from(memberships)
      .innerJoin(membershipTiers, eq(membershipTiers.id, memberships.tierId))
      .where(eq(memberships.customerId, c.id))
      .limit(1),
    db
      .select({ balance: sql<number>`coalesce(sum(${pointsLedger.points}), 0)::int` })
      .from(pointsLedger)
      .where(eq(pointsLedger.customerId, c.id)),
    db
      .select({ activeCoupons: sql<number>`count(*)::int` })
      .from(coupons)
      .where(and(eq(coupons.customerId, c.id), eq(coupons.status, "active"))),
  ]);

  return {
    ...c,
    tierName: m?.tierName ?? "LAVENDER",
    points: Number(pts?.balance ?? 0),
    activeCoupons: Number(cp?.activeCoupons ?? 0),
  };
}

function formatMemberSummary(
  member: { firstName: string; code: string; tierName: string; points: number; activeCoupons: number },
  appUrl: string,
  note?: string,
) {
  const campaignNotice = getPointsCampaignNotice();
  const lines = [
    ...(note ? [note] : []),
    `คุณ${member.firstName} (${member.code})`,
    `ระดับสมาชิก: ${member.tierName}`,
    `แต้มสะสมคงเหลือ: ${member.points.toLocaleString()} แต้ม${campaignNotice ? " (ช่วงทดสอบ)" : ""}`,
    `คูปองของคุณในระบบ: ${member.activeCoupons} ใบ`,
    ...(campaignNotice ? [campaignNotice.lineNotice] : []),
    `ดูบัตรสมาชิกและแลกสิทธิ์: ${appUrl}/member/login`,
  ];
  return lines.join("\n");
}

export async function handleLineWebhook(request: Request, slug: LineBranchSlug | null) {
  const cfg = slug ? getLineBranchConfig(slug) : null;
  const channelSecret = slug ? cfg?.channelSecret : process.env.LINE_CHANNEL_SECRET;
  const accessToken = slug ? cfg?.channelAccessToken : process.env.LINE_CHANNEL_ACCESS_TOKEN;
  const branchCode = cfg?.branchCode ?? "GARDEN";
  const branchLabel = cfg?.branchName ?? "MANA Group";

  const rawBody = await request.text();
  const lineSig = request.headers.get("x-line-signature");
  const authorized = channelSecret
    ? verifyLineSignature(rawBody, lineSig, channelSecret)
    : verifyApiKey(request.headers.get("x-api-key"));

  if (!authorized) {
    return NextResponse.json({ error: "Unauthorized webhook signature" }, { status: 401 });
  }

  let json: unknown;
  try {
    json = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = lineWebhookSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid LINE webhook payload" }, { status: 400 });
  }

  const appUrl = (process.env.NEXT_PUBLIC_APP_URL ?? new URL(request.url).origin).replace(/\/$/, "");
  const isLive = Boolean(channelSecret && accessToken);

  // Optional non-blocking relay to preserve any existing webhook handler (e.g., Google Apps Script on MANA Garden).
  const forwardUrl =
    slug === "garden"
      ? process.env.LINE_GARDEN_FORWARD_WEBHOOK_URL
      : slug === "ratchayothin"
        ? process.env.LINE_RATCHA_FORWARD_WEBHOOK_URL
        : undefined;
  if (forwardUrl) {
    fetch(forwardUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(lineSig ? { "x-line-signature": lineSig } : {}),
      },
      body: rawBody,
    }).catch((err) => console.error("LINE webhook forward failed:", err));
  }

  const events = parsed.data.events;
  let replied = 0;

  for (const ev of events) {
    const userId = ev.source?.userId ?? null;
    const text = ev.message?.type === "text" ? (ev.message.text ?? "").trim() : "";
    let summary = `[${branchLabel}] LINE ${ev.type}${userId ? ` from ${userId.slice(0, 10)}…` : ""}`;
    let replyMessage: string | null = null;

    if (ev.type === "follow") {
      const regUrl = `${appUrl}/member/register?branch=${branchCode}`;
      const campaignNotice = getPointsCampaignNotice();
      replyMessage = [
        `ยินดีต้อนรับสู่ ${branchLabel} ค่ะ/ครับ`,
        `• สมัครสมาชิกฟรี: ${regUrl}`,
        `• สมาชิกเดิม: เข้าสู่ระบบบนเว็บไซต์เพื่อยืนยันเบอร์โทรและเชื่อมบัญชี LINE`,
        ...(campaignNotice ? [`• ${campaignNotice.lineNotice}`] : []),
      ].join("\n");
    } else if (ev.type === "message" && text) {
      if (isPointInquiryText(text)) {
        const linked = userId ? await getMemberSnapshot(eq(customers.lineId, userId)) : null;
        if (linked && hasVerifiedLineLink(linked.lineId, userId)) {
          replyMessage = formatMemberSummary(linked, appUrl);
        } else {
          const regUrl = `${appUrl}/member/register?branch=${branchCode}`;
          replyMessage = [
            "กรุณาเข้าสู่ระบบบนเว็บไซต์และยืนยันเบอร์โทรศัพท์เพื่อเชื่อมบัญชี LINE และดูข้อมูลสมาชิกค่ะ/ครับ",
            `หากยังไม่เป็นสมาชิก สมัครได้ที่: ${regUrl}`,
          ].join("\n");
        }
      }
    }

    if (replyMessage && ev.replyToken && accessToken) {
      const ok = await replyLineText(ev.replyToken, accessToken, replyMessage);
      if (ok) replied += 1;
      summary += ok ? " · replied" : " · reply failed";
    } else if (!isLive) {
      summary += " (waiting for LINE token)";
    }

    await logIntegrationEvent({
      source: "line",
      eventType: `line.${ev.type}`,
      externalId: ev.webhookEventId ?? null,
      status: isLive ? "processed" : "mock",
      summary,
      payload: {
        branch: slug ?? "default",
        type: ev.type,
        sourceType: ev.source?.type ?? null,
        hasMessage: Boolean(ev.message),
      },
    });
  }

  if (events.length > 0) {
    await logAudit({
      userId: null,
      action: "webhook.line.received",
      entity: "integration",
      details: {
        branch: slug ?? "default",
        count: events.length,
        replied,
        types: events.map((e) => e.type),
        mode: isLive ? "live" : "mock",
      },
    });
  }

  return NextResponse.json({
    ok: true,
    branch: slug ?? "default",
    received: events.length,
    replied,
    mode: isLive ? "live" : "mock",
  });
}
