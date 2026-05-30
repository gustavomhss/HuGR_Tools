import { z } from "zod";

export const RegionServiceMapInput = z.object({
  region_names: z.array(z.string().max(100)).optional().describe("Filter by specific region names"),
});

export type RegionServiceMapParams = z.infer<typeof RegionServiceMapInput>;
