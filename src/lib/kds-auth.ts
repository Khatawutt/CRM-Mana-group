import { verifyApiKey } from "./api-auth";
import type { Role } from "@/db/schema";

/** Server-to-server ingress may use the legacy shared key or a branch key. */
export function verifyIntegrationKey(provided: string | null, branchCode?: string): boolean {
  if (verifyApiKey(provided, process.env.INTEGRATION_API_KEY)) return true;
  if (!provided || !branchCode || !/^[A-Z0-9_]+$/.test(branchCode)) return false;
  return verifyApiKey(provided, process.env[`INTEGRATION_API_KEY_${branchCode}`]);
}

export type QueueKeyAuth = "authorized" | "forbidden" | "unauthorized";

/** Queue routes accept branch credentials only and distinguish wrong-branch use. */
export function authorizeBranchQueueKey(provided: string | null, branchCode: string): QueueKeyAuth {
  if (!provided) return "unauthorized";
  if (!/^[A-Z0-9_]+$/.test(branchCode)) return "unauthorized";
  if (verifyApiKey(provided, process.env[`INTEGRATION_API_KEY_${branchCode}`])) return "authorized";

  const configuredBranchCodes = Object.keys(process.env)
    .filter((key) => key.startsWith("INTEGRATION_API_KEY_"))
    .map((key) => key.slice("INTEGRATION_API_KEY_".length));
  return configuredBranchCodes.some((code) => code !== branchCode && /^[A-Z0-9_]+$/.test(code)
    && verifyApiKey(provided, process.env[`INTEGRATION_API_KEY_${code}`]))
    ? "forbidden"
    : "unauthorized";
}

export function canReadQueue(role: Role, assignedBranchId: number | null, targetBranchId: number): boolean {
  if (role === "bom" || role === "owner") return true;
  return (role === "staff" || role === "supervisor") && assignedBranchId === targetBranchId;
}

export function canMutateQueue(role: Role, assignedBranchId: number | null, targetBranchId: number): boolean {
  if (role === "bom") return true;
  return (role === "staff" || role === "supervisor") && assignedBranchId === targetBranchId;
}

export function hasSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try { return new URL(origin).origin === new URL(request.url).origin; } catch { return false; }
}
