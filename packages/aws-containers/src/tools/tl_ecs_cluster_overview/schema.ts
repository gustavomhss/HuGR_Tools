import { z } from "zod";

export const EcsClusterOverviewInput = z.object({
  limit: z.number().optional().default(50).describe("Max clusters to return (default: 50)"),
});

export type EcsClusterOverviewParams = z.infer<typeof EcsClusterOverviewInput>;
