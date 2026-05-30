import { z } from "zod";

export const DbInstanceListInput = z.object({
  engine_filter: z.string().max(4096).optional().describe("Filter by engine (e.g., mysql, postgres, aurora-mysql)"),
  limit: z.number().optional().default(50).describe("Max instances to return (default: 50)"),
  cursor: z.string().max(1024).optional().describe("Continuation token from a prior truncated call to page beyond 1,000 instances"),
});

export type DbInstanceListParams = z.infer<typeof DbInstanceListInput>;
