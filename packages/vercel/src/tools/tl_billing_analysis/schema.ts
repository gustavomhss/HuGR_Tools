import { z } from "zod";

export const BillingAnalysisInput = z.object({
  team_id: z
    .string().max(1024)
    .describe("The Vercel team ID to scope all billing data retrieval to a specific team"),
  start_date: z
    .string().max(1024)
    .optional()
    .describe(
      "ISO 8601 start date to filter billing charges from this date onward (e.g. 2024-01-01)",
    ),
  end_date: z
    .string().max(1024)
    .optional()
    .describe(
      "ISO 8601 end date to filter billing charges up to and including this date (e.g. 2024-01-31)",
    ),
  limit: z
    .number()
    .optional()
    .default(50)
    .describe("Maximum number of billing charges to retrieve in a single request page"),
}).strict();

export type BillingAnalysisParams = z.infer<typeof BillingAnalysisInput>;
