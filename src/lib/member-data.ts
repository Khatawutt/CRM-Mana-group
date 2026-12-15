import "server-only";
import QRCode from "qrcode";
import { asc } from "drizzle-orm";
import { db } from "@/db";
import { membershipTiers } from "@/db/schema";
import { getCustomer } from "@/lib/customers";

export async function getMemberOverview(customerId: number) {
  const data = await getCustomer(customerId);
  if (!data) return null;
  const tiers = await db.select().from(membershipTiers).orderBy(asc(membershipTiers.rank));
  const current = data.membership?.tier ?? tiers[0];
  const next = tiers.find((t) => t.rank === current.rank + 1) ?? null;
  const spend = data.stats.tierSpendSatang;
  const progress = next
    ? Math.min(1, Math.max(0, (spend - current.minSpendSatang) / Math.max(1, next.minSpendSatang - current.minSpendSatang)))
    : 1;
  return {
    ...data,
    tiers,
    current,
    next,
    progress,
    toNextSatang: next ? Math.max(0, next.minSpendSatang - spend) : 0,
  };
}

/** QR the staff scan (or type) to find the member at the counter. Encodes only the member code. */
export async function memberQrSvg(code: string) {
  return QRCode.toString(code, {
    type: "svg",
    margin: 0,
    errorCorrectionLevel: "M",
    color: { dark: "#102D25", light: "#00000000" },
  });
}
