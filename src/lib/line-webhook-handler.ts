import { NextResponse } from "next/server";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { coupons, customers, memberships, membershipTiers, pointsLedger } from "@/db/schema";
import { verifyApiKey, verifyLineSignature } from "@/lib/api-auth";
import { logAudit } from "@/lib/audit";
import { logIntegrationEvent } from "@/lib/integration-events";
import {
  extractThaiPhoneFromText,
  getLineBranchConfig,
  isPointInquiryText,
  replyLineText,
  type LineBranchSlug,
} from "@/lib/line";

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
  const lines = [
    ...(note ? [note] : []),
    `คุณ${member.firstName} (${member.code})`,
    `ระดับสมาชิก: ${member.tierName}`,
    `แต้มสะสมคงเหลือ: ${member.points.toLocaleString()} แต้ม`,
    `คูปองที่ใช้ได้: ${member.activeCoupons} ใบ`,
    `ดูบัตรสมาชิกและแลกสิทธิ์: ${appUrl}/member/login`,
  ];
  return lines.join("\n");
}

export async function handleLineWebhook(request: Request, slug: LineBranchSlug | null) {
  const cfg = slug ? getLineBranchConfig(slug) : null;
  const channelSecret = cfg?.channelSecret ?? process.env.LINE_CHANNEL_SECRET;
  const accessToken = cfg?.channelAccessToken ?? process.env.LINE_CHANNEL_ACCESS_TOKEN;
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
      const regUrl = `${appUrl}/member/register?branch=${branchCode}${userId ? `&lineId=${encodeURIComponent(userId)}` : ""}`;
      replyMessage = [
        `ยินดีต้อนรับสู่ ${branchLabel} ค่ะ/ครับ`,
        `• สมัครสมาชิกฟรี: ${regUrl}`,
        `• สมาชิกเดิม: พิมพ์ "เบอร์โทรศัพท์" ของคุณในแชทนี้เพื่อเชื่อมบัญชีและเช็กแต้มได้ทันทีค่ะ/ครับ`,
      ].join("\n");
    } else if (ev.type === "message" && text) {
      const phone = extractThaiPhoneFromText(text);
      if (phone) {
        const member = await getMemberSnapshot(eq(customers.phone, phone));
        if (member) {
          if (userId && !member.lineId) {
            await db.update(customers).set({ lineId: userId, updatedAt: new Date() }).where(eq(customers.id, member.id));
            summary += ` · linked ${member.code}`;
            replyMessage = formatMemberSummary(member, appUrl, "เชื่อมบัญชี LINE กับสมาชิกเรียบร้อยแล้วค่ะ/ครับ");
          } else if (userId && member.lineId === userId) {
            replyMessage = formatMemberSummary(member, appUrl);
          } else {
            replyMessage = formatMemberSummary(member, appUrl);
          }
        } else {
          const regUrl = `${appUrl}/member/register?branch=${branchCode}&phone=${encodeURIComponent(phone)}${userId ? `&lineId=${encodeURIComponent(userId)}` : ""}`;
          replyMessage = `ยังไม่พบสมาชิกที่ใช้เบอร์ ${phone}\nสมัครสมาชิกฟรีได้ที่: ${regUrl}`;
        }
      } else if (isPointInquiryText(text)) {
        const linked = userId ? await getMemberSnapshot(eq(customers.lineId, userId)) : null;
        if (linked) {
          replyMessage = formatMemberSummary(linked, appUrl);
        } else {
          const regUrl = `${appUrl}/member/register?branch=${branchCode}${userId ? `&lineId=${encodeURIComponent(userId)}` : ""}`;
          replyMessage = [
            "กรุณาพิมพ์เบอร์โทรศัพท์ที่สมัครสมาชิกไว้ในแชทนี้ เพื่อเช็กแต้มและเชื่อมบัญชี LINE ค่ะ/ครับ",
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
