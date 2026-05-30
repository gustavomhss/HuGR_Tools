import { z } from "zod";

export const FunctionListOverviewInput = z.object({
  limit: z.number().optional().default(50).describe("Max functions to return (default: 50)"),
  runtime_filter: z.string().max(4096).optional().describe("Filter by runtime (e.g., python3.12)"),
  cursor: z.string().max(1024).optional().describe("Continuation token from a prior truncated call to page beyond 500 functions"),
});

export type FunctionListOverviewParams = z.infer<typeof FunctionListOverviewInput>;
