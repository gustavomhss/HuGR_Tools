import { z } from "zod";

export const DailyRevenueReconciliationInput = z.object({
  date: z.string().max(1024).describe(
    "The calendar date to reconcile in YYYY-MM-DD format (e.g., 2024-01-15). Used to derive UTC day boundary Unix timestamps for charge and refund queries.",
  ),
  currency: z.string().max(256).optional().describe(
    "3-letter ISO currency code to filter results (e.g., 'usd', 'eur'). When omitted, all currencies present in the date's charges are included.",
  ),
  limit: z.number().optional().default(100).describe(
    "Maximum number of records to fetch per API call (1–100). Reduce for large-volume days; 100 is recommended for complete daily coverage.",
  ),
  include_payment_records: z.boolean().optional().default(true).describe(
    "When true, fetches off-Stripe payment attempt records from /v1/payment_attempt_records for gap identification. Set to false to skip if no third-party processor data is expected.",
  ),
  starting_after: z.string().max(1024).optional().describe(
    "Stripe pagination cursor — the ID of the last charge from the previous page. Pass to continue past a truncation hint.",
  ),
  ending_before: z.string().max(1024).optional().describe(
    "Stripe pagination cursor — the ID of the first charge of the next page, for reverse pagination.",
  ),
}).strict();

export type DailyRevenueReconciliationParams = z.infer<typeof DailyRevenueReconciliationInput>;
