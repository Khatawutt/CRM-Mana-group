import { verifyApiKey } from "./api-auth";

/** Allows the shared integration key or a key restricted to one normalized branch. */
export function verifyIntegrationKey(provided: string | null, branchCode?: string): boolean {
  if (verifyApiKey(provided, process.env.INTEGRATION_API_KEY)) return true;
  if (!provided || !branchCode || !/^[A-Z0-9_]+$/.test(branchCode)) return false;
  return verifyApiKey(provided, process.env[`INTEGRATION_API_KEY_${branchCode}`]);
}
