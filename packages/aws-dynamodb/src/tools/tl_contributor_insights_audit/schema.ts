import { z } from "zod";

export const ContributorInsightsAuditInput = z.object({
  table_name: z.string().describe("DynamoDB table name to audit contributor insights"),
});

export type ContributorInsightsAuditParams = z.infer<typeof ContributorInsightsAuditInput>;
