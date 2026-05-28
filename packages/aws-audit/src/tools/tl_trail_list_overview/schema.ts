import { z } from "zod";

export const TrailListOverviewInput = z.object({
  include_shadow_trails: z.boolean().optional().describe("Include shadow trails from other regions (default false)"),
});

export type TrailListOverviewParams = z.infer<typeof TrailListOverviewInput>;
