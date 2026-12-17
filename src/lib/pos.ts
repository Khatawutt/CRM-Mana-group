import { z } from "zod";
import { normalizePhone } from "./format";

export const posTransactionSchema = z.object({
  branchCode: z.string().trim().min(1).max(30),
  billNo: z.string().trim().min(1).max(60),
  netAmountBaht: z.number().positive().max(10_000_000),
  guests: z.number().int().min(1).max(500).optional(),
  occurredAt: z.string().datetime().optional(),
  memberCode: z.string().trim().max(30).optional(),
  phone: z.string().trim().max(30).optional(),
  note: z.string().trim().max(200).optional(),
});

export type PosTransactionInput = z.infer<typeof posTransactionSchema>;

export function parsePosTransaction(raw: unknown) {
  const res = posTransactionSchema.safeParse(raw);
  if (!res.success) return res;
  const d = res.data;
  return {
    success: true as const,
    data: {
      ...d,
      branchCode: d.branchCode.toUpperCase(),
      memberCode: d.memberCode ? d.memberCode.toUpperCase() : undefined,
      phone: d.phone ? normalizePhone(d.phone) : undefined,
    },
  };
}
