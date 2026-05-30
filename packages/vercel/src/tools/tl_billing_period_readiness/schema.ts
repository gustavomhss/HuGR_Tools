import { z } from "zod";

export const BillingPeriodReadinessInput = z.object({
  team_id: z
    .string().max(1024)
    .optional()
    .describe(
      "Vercel team ID to scope installation listing to a specific team; defaults to the authenticated user's default team",
    ),
  limit: z
    .number()
    .optional()
    .default(50)
    .describe(
      "Maximum number of installations to retrieve per request (1-100); reduce for large teams with many marketplace installations",
    ),
}).strict();

export type BillingPeriodReadinessParams = z.infer<typeof BillingPeriodReadinessInput>;
