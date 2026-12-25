import { NextResponse } from "next/server";
import { z } from "zod";
import { verifyApiKey } from "@/lib/api-auth";
import { logIntegrationEvent } from "@/lib/integration-events";
import { POINTS_CAMPAIGN_KEY, POINTS_CAMPAIGN_START_ISO } from "@/lib/points-campaign";
import { executePointsReset, getPointsCampaignStatus } from "@/lib/points-reset";

export const dynamic = "force-dynamic";

const resetBodySchema = z
  .object({
    dryRun: z.boolean().optional(),
    force: z.boolean().optional(),
    note: z.string().trim().max(150).optional(),
  })
  .optional();

function authorizeResetRequest(request: Request): boolean {
  if (verifyApiKey(request.headers.get("x-api-key"))) return true;
  const authHeader = request.headers.get("authorization");
  if (authHeader?.startsWith("Bearer ")) {
    const token = authHeader.slice("Bearer ".length).trim();
    if (verifyApiKey(token, process.env.CRON_SECRET)) return true;
  }
  return false;
}

export async function GET(request: Request) {
  if (!authorizeResetRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const status = await getPointsCampaignStatus();
  return NextResponse.json({ ok: true, ...status });
}

export async function POST(request: Request) {
  if (!authorizeResetRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let rawBody: unknown = undefined;
  const text = await request.text();
  if (text.trim().length > 0) {
    try {
      rawBody = JSON.parse(text);
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
  }

  const parsed = resetBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid payload" }, { status: 400 });
  }
  const opts = parsed.data ?? {};

  if (opts.dryRun) {
    const status = await getPointsCampaignStatus();
    return NextResponse.json({ ok: true, dryRun: true, ...status });
  }

  const result = await executePointsReset({
    mode: opts.force ? "manual" : "launch",
    triggerSource: "api",
    note: opts.note ?? null,
  });

  if (result.skippedBeforeLaunch) {
    return NextResponse.json({
      ok: true,
      executed: false,
      skippedBeforeLaunch: true,
      campaignKey: POINTS_CAMPAIGN_KEY,
      launchAt: POINTS_CAMPAIGN_START_ISO,
      message: "Campaign launch date (1/1/2570 00:00 +07:00) has not arrived yet. Pass force: true to reset test points early.",
    });
  }

  await logIntegrationEvent({
    source: "api",
    eventType: result.isLaunchReset ? "points.campaign.launch_reset" : "points.campaign.manual_reset",
    externalId: result.record?.campaignKey ?? POINTS_CAMPAIGN_KEY,
    status: result.alreadyExecuted ? "duplicate" : "processed",
    summary: result.alreadyExecuted
      ? `Launch points reset already executed (${POINTS_CAMPAIGN_KEY})`
      : `Reset ${result.record.resetMembersCount} members (-${result.record.totalPointsCleared} pts), rejected ${result.record.rejectedRequestsCount} pending requests`,
  });

  return NextResponse.json({
    ok: true,
    executed: result.executed,
    alreadyExecuted: result.alreadyExecuted,
    isLaunchReset: result.isLaunchReset,
    extendedRewardsCount: result.extendedRewardsCount,
    record: result.record,
  });
}
