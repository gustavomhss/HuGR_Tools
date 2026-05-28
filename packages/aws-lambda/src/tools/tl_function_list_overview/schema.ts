import { z } from "zod";

export const FunctionListOverviewInput = z.object({
  limit: z.number().optional().default(50).describe("Max functions to return (default: 50)"),
  runtime_filter: z.string().optional().describe("Filter by runtime (e.g., python3.12)"),
});

export type FunctionListOverviewParams = z.infer<typeof FunctionListOverviewInput>;
