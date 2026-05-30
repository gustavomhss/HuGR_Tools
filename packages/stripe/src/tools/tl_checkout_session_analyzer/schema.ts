import { z } from "zod";

export const CheckoutSessionAnalyzerInput = z.object({
  mode: z.enum(["spike", "conversion"]).describe(
    "Analysis mode: 'spike' for expiry spike investigation (billing_support_lead) or 'conversion' for campaign conversion analysis (growth_pm)",
  ),
  time_from: z.string().max(1024).describe(
    "Start of the analysis window as Unix timestamp in seconds (e.g. '1700000000')",
  ),
  time_to: z.string().max(1024).describe(
    "End of the analysis window as Unix timestamp in seconds (e.g. '1700086400')",
  ),
  limit: z.number().optional().default(100).describe(
    "Maximum number of sessions to retrieve per API page (1–100)",
  ),
  complaint_customer_ids: z.array(z.string().max(100)).optional().describe(
    "Spike mode only — customer IDs from complaint tickets to correlate against expired sessions",
  ),
}).strict();

export type CheckoutSessionAnalyzerParams = z.infer<typeof CheckoutSessionAnalyzerInput>;
