import { handleLineWebhook } from "@/lib/line-webhook-handler";

/** Default LINE Messaging API webhook endpoint (fallback for single-channel setup). */
export async function POST(request: Request) {
  return handleLineWebhook(request, null);
}
