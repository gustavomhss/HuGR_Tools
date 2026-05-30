import { z } from "zod";

export const TableListOverviewInput = z.object({
  limit: z.number().optional().describe("Maximum number of tables to return (default 100)"),
  cursor: z.string().max(1024).optional().describe("Continuation token (LastEvaluatedTableName) from a prior truncated call to page beyond 1,000 tables"),
});

export type TableListOverviewParams = z.infer<typeof TableListOverviewInput>;
