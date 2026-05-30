import { z } from "zod";

export const BalanceFundFlowReconciliationInput = z.object({
  date_from: z.number().describe(
    "Start of the reconciliation window as a Unix timestamp in seconds (e.g., 1706745600 for 2024-02-01 00:00:00 UTC)",
  ),
  date_to: z.number().describe(
    "End of the reconciliation window as a Unix timestamp in seconds (e.g., 1709251199 for 2024-02-29 23:59:59 UTC)",
  ),
  currency: z.string().max(256).optional().describe(
    "ISO 4217 lowercase currency code to filter all fund flow streams (e.g., usd, eur, gbp). Applies to balance transactions, transfers, and payouts.",
  ),
  limit: z.number().optional().default(100).describe(
    "Maximum number of records to retrieve per entity list call (1-100). Applies to balance transactions, transfers, and payouts.",
  ),
}).strict();

export type BalanceFundFlowReconciliationParams = z.infer<typeof BalanceFundFlowReconciliationInput>;
