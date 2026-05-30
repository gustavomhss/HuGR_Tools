import { z } from "zod";

export const AuthorizationPatternAnalysisInput = z.object({
  analysis_mode: z
    .string().max(1024)
    .describe(
      "Adaptive analysis mode selector: 'spend_spike' groups authorizations by MCC and cardholder to surface anomalous spend concentration; 'decline_rate' ranks decline reason codes by frequency and total impact amount.",
    ),
  created_gte: z
    .number()
    .describe(
      "Unix timestamp (seconds since epoch) for the start of the analysis window. All authorizations created at or after this time are included in the pattern computation.",
    ),
  created_lte: z
    .number()
    .optional()
    .describe(
      "Unix timestamp (seconds since epoch) for the end of the analysis window. If omitted, defaults to the current time.",
    ),
  card_id: z
    .string().max(1024)
    .optional()
    .describe(
      "Optional Issuing card ID (ic_xxx) to restrict authorization analysis to a single card's authorization history.",
    ),
  cardholder_id: z
    .string().max(1024)
    .optional()
    .describe(
      "Optional Issuing cardholder ID (ich_xxx) to restrict analysis to authorizations from a specific cardholder.",
    ),
  status: z
    .string().max(256)
    .optional()
    .describe(
      "Optional filter for authorization status. Accepted values: 'pending', 'closed', or 'reversed'. Omit to include all statuses.",
    ),
  limit: z
    .number()
    .default(100)
    .describe(
      "Maximum number of authorizations to retrieve (1–100). Defaults to 100 for comprehensive pattern analysis across the time window.",
    ),
  starting_after: z
    .string().max(1024)
    .optional()
    .describe(
      "Stripe pagination cursor — the ID of the last authorization from the previous page. Pass to continue past a truncation hint.",
    ),
  ending_before: z
    .string().max(1024)
    .optional()
    .describe(
      "Stripe pagination cursor — the ID of the first authorization of the next page, for reverse pagination.",
    ),
}).strict();

export type AuthorizationPatternAnalysisParams = z.infer<typeof AuthorizationPatternAnalysisInput>;
