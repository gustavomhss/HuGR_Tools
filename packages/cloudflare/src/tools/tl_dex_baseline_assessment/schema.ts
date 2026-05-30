import { z } from "zod";

export const DexBaselineAssessmentInput = z.object({
  account_id: z.string().max(1024).describe(
    "The Cloudflare account ID for which to assess DEX test infrastructure readiness",
  ),
  from: z.string().max(1024).optional().describe(
    "Start of the time window for DEX data retrieval in ISO 8601 format (e.g., 2024-01-01T00:00:00Z)",
  ),
  to: z.string().max(1024).optional().describe(
    "End of the time window for DEX data retrieval in ISO 8601 format (e.g., 2024-01-01T01:00:00Z)",
  ),
  page: z.number().optional().default(1).describe(
    "Page number for paginating test and fleet device results when the account has many records",
  ),
  per_page: z.number().optional().default(50).describe(
    "Number of records to return per page; controls data volume per request for tests and fleet devices",
  ),
}).strict();

export type DexBaselineAssessmentParams = z.infer<typeof DexBaselineAssessmentInput>;
