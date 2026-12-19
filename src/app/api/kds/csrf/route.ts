import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { can } from "@/lib/permissions";
import { issueCsrfToken } from "@/lib/csrf";

const noStore = { "Cache-Control": "no-store" };

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: noStore });
  if (!can(user.role, "kds.view")) return NextResponse.json({ error: "Forbidden" }, { status: 403, headers: noStore });
  try {
    const csrf = issueCsrfToken(user.id);
    return NextResponse.json(csrf, { headers: noStore });
  } catch {
    return NextResponse.json({ error: "CSRF secret unavailable" }, { status: 500, headers: noStore });
  }
}
