import { z } from "zod";

export const RegionServiceMapInput = z.object({
  region_names: z.array(z.string()).optional().describe("Filter by specific region names"),
});

export type RegionServiceMapParams = z.infer<typeof RegionServiceMapInput>;
