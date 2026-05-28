import { z } from "zod";

export const TableScalingReviewInput = z.object({
  table_name: z.string().describe("DynamoDB table name to review scaling configuration"),
});

export type TableScalingReviewParams = z.infer<typeof TableScalingReviewInput>;
