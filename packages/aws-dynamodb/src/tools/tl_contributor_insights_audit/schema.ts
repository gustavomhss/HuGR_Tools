import { z } from "zod";

export const ContributorInsightsAuditInput = z.object({
  table_name: z.string().max(256).describe("DynamoDB table name to audit contributor insights"),
});

export type ContributorInsightsAuditParams = z.infer<typeof ContributorInsightsAuditInput>;
