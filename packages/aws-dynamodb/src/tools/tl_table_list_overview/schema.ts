import { z } from "zod";

export const TableListOverviewInput = z.object({
  limit: z.number().optional().describe("Maximum number of tables to return (default 100)"),
});

export type TableListOverviewParams = z.infer<typeof TableListOverviewInput>;
