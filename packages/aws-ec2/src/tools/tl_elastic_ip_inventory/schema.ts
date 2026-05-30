import { z } from "zod";

export const ElasticIpInventoryInput = z.object({
  allocation_ids: z.array(z.string().max(100)).optional().describe("Filter by specific allocation IDs"),
});

export type ElasticIpInventoryParams = z.infer<typeof ElasticIpInventoryInput>;
