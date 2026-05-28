import { z } from "zod";

export const TableCostOptimizerInput = z.object({
  table_name: z.string().describe("DynamoDB table name to analyze for cost optimization"),
});

export type TableCostOptimizerParams = z.infer<typeof TableCostOptimizerInput>;
