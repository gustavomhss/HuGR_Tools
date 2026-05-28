import { z } from "zod";
export const CacheClusterHealthInput = z.object({
  limit: z.number().optional().default(20).describe("Max clusters (default: 20)"),
});
export type CacheClusterHealthParams = z.infer<typeof CacheClusterHealthInput>;
