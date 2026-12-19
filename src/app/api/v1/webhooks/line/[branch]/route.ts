import { NextResponse } from "next/server";
import { resolveLineBranchSlug } from "@/lib/line";
import { handleLineWebhook } from "@/lib/line-webhook-handler";

/**
 * Branch-specific LINE OA webhook endpoints:
 * - POST /api/v1/webhooks/line/garden       (MANA Garden @087xjlha)
 * - POST /api/v1/webhooks/line/ratchayothin (MANA Ratchayothin)
 */
export async function POST(request: Request, context: { params: Promise<{ branch: string }> }) {
  const { branch } = await context.params;
  const slug = resolveLineBranchSlug(branch);
  if (!slug) {
    return NextResponse.json({ error: `Unknown LINE OA branch: ${branch}` }, { status: 404 });
  }
  return handleLineWebhook(request, slug);
}
