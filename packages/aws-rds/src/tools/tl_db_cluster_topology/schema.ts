import { z } from "zod";

export const DbClusterTopologyInput = z.object({
  cluster_id: z.string().max(1024).optional().describe("Specific cluster identifier (omit for all clusters)"),
});

export type DbClusterTopologyParams = z.infer<typeof DbClusterTopologyInput>;
