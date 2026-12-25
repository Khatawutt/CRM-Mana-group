export const toSatang = (baht: number) => Math.round(baht * 100);

export function formatBaht(satang: number, digits = 0) {
  return (
    "฿" +
    (satang / 100).toLocaleString("en-US", {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    })
  );
}

export const formatNumber = (n: number) => n.toLocaleString("en-US");

export const formatPercent = (ratio: number | null) =>
  ratio === null || Number.isNaN(ratio) ? "—" : `${Math.round(ratio * 100)}%`;

export function formatDate(d: Date | string | null | undefined) {
  if (!d) return "—";
  const date = typeof d === "string" ? new Date(d) : d;
  return date.toLocaleDateString("th-TH", {
    timeZone: "Asia/Bangkok",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function formatDateTime(d: Date | string | null | undefined) {
  if (!d) return "—";
  const date = typeof d === "string" ? new Date(d) : d;
  return date.toLocaleString("th-TH", {
    timeZone: "Asia/Bangkok",
    day: "numeric",
    month: "short",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Keep digits only; convert +66 prefix to 0. */
export function normalizePhone(input: string) {
  let digits = input.replace(/\D/g, "");
  if (digits.startsWith("66") && digits.length === 11) digits = "0" + digits.slice(2);
  return digits;
}

export const isValidThaiMobile = (digits: string) => /^0\d{8,9}$/.test(digits);

export function displayPhone(digits: string) {
  if (digits.length === 10) return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
  return digits;
}

export function maskPhone(digits: string) {
  if (digits.length < 4) return "***";
  return `${digits.slice(0, 3)}-xxx-${digits.slice(-4)}`;
}

export const customerCode = (id: number) => `MANA-${String(id).padStart(6, "0")}`;

export const fullName = (c: { firstName: string; lastName: string | null; nickname?: string | null }) =>
  [c.firstName, c.lastName].filter(Boolean).join(" ") + (c.nickname ? ` (${c.nickname})` : "");
