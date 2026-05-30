import { z } from "zod";

export const BillingCostAnalysisInput = z.object({
  account_id: z.string().max(1024).describe(
    "The Cloudflare account ID to investigate for billing cost analysis"
  ),
  billing_period_start: z.string().max(1024).optional().describe(
    "Start date for pay-as-you-go usage period in ISO 8601 format (e.g. 2024-01-01)"
  ),
  billing_period_end: z.string().max(1024).optional().describe(
    "End date for pay-as-you-go usage period in ISO 8601 format (e.g. 2024-01-31)"
  ),
}).strict();

export type BillingCostAnalysisParams = z.infer<typeof BillingCostAnalysisInput>;
