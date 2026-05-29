import { z } from "zod";

export const EmrClusterHealthInput = z.object({
  cluster_states: z.array(z.string()).optional().describe("Filter by cluster states (e.g., RUNNING, WAITING, TERMINATED)"),
  limit: z.number().optional().default(20).describe("Max clusters to return (default: 20)"),
  cursor: z.string().optional().describe("Continuation token from a prior truncated call to page beyond 1,000 clusters"),
});

export type EmrClusterHealthParams = z.infer<typeof EmrClusterHealthInput>;
