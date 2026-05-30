import { z } from "zod";

export const FeeChargeReconciliationInput = z.object({
  date_from: z.number().describe(
    "Start of the reconciliation window as a Unix timestamp in seconds (e.g. 1700000000)",
  ),
  date_to: z.number().describe(
    "End of the reconciliation window as a Unix timestamp in seconds (e.g. 1700086399)",
  ),
  account_id: z.string().max(1024).optional().describe(
    "Connected account ID to scope the fee query (e.g. acct_1234). Omit to include all connected accounts.",
  ),
  mode: z.enum(["engineering", "finance"]).optional().default("engineering").describe(
    "Analysis mode: 'engineering' for charge-level gap analysis with refund inspection, 'finance' for aggregated daily revenue summary.",
  ),
  currency: z.string().max(256).optional().describe(
    "ISO 4217 currency code to filter fees (e.g. usd, eur). Omit to include all currencies.",
  ),
  limit: z.number().optional().default(100).describe(
    "Maximum number of application fees to retrieve per page (1-100). Defaults to 100.",
  ),
}).strict();

export type FeeChargeReconciliationParams = z.infer<typeof FeeChargeReconciliationInput>;
