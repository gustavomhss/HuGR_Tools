import { z } from "zod";

export const EcsClusterOverviewInput = z.object({
  limit: z.number().optional().default(50).describe("Max clusters to return (default: 50)"),
  cursor: z.string().max(1024).optional().describe("Continuation token from a prior truncated call to page beyond 1,000 clusters"),
});

export type EcsClusterOverviewParams = z.infer<typeof EcsClusterOverviewInput>;
