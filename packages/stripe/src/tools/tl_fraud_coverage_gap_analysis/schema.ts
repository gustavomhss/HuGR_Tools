import { z } from "zod";

export const FraudCoverageGapAnalysisInput = z.object({
  created_gte: z
    .number()
    .describe(
      "Start of analysis window as Unix timestamp (inclusive). Filters charges, EFWs, and disputes created on or after this time.",
    ),
  created_lte: z
    .number()
    .describe(
      "End of analysis window as Unix timestamp (inclusive). Filters charges, EFWs, and disputes created on or before this time.",
    ),
  mode: z
    .string().max(256)
    .optional()
    .default("both")
    .describe(
      "Analysis mode: 'radar_tuning' for post-incident Radar rule coverage gap analysis, 'dispute_rate' for quarterly dispute rate vs Visa threshold reporting, or 'both' for full combined analysis.",
    ),
  currency: z
    .string().max(256)
    .optional()
    .describe(
      "Filter charges by ISO 4217 currency code (e.g. 'usd'). If omitted, all currencies are included.",
    ),
  limit: z
    .number()
    .optional()
    .default(100)
    .describe(
      "Maximum number of records to retrieve per entity per page (charges, EFWs, disputes). Stripe maximum is 100.",
    ),
}).strict();

export type FraudCoverageGapAnalysisParams = z.infer<typeof FraudCoverageGapAnalysisInput>;
