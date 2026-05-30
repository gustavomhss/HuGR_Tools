import { z } from "zod";

export const TableCostOptimizerInput = z.object({
  table_name: z.string().max(256).describe("DynamoDB table name to analyze for cost optimization"),
});

export type TableCostOptimizerParams = z.infer<typeof TableCostOptimizerInput>;
