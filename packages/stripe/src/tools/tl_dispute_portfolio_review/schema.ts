import { z } from "zod";

export const DisputePortfolioReviewInput = z.object({
  status: z
    .string().max(256)
    .nullable()
    .optional()
    .default(null)
    .describe(
      "Filter disputes by status: unsubmitted, submitted, won, lost, or expired. Omit to retrieve all statuses for a full portfolio view.",
    ),
  limit: z
    .number()
    .optional()
    .default(100)
    .describe(
      "Maximum number of disputes to retrieve per request (1-100). Defaults to 100 for full portfolio coverage.",
    ),
  created_gte: z
    .number()
    .nullable()
    .optional()
    .default(null)
    .describe(
      "Unix timestamp. Return only disputes created on or after this date to scope the review window.",
    ),
  created_lte: z
    .number()
    .nullable()
    .optional()
    .default(null)
    .describe(
      "Unix timestamp. Return only disputes created on or before this date to scope the review window.",
    ),
}).strict();

export type DisputePortfolioReviewParams = z.infer<typeof DisputePortfolioReviewInput>;
