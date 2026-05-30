import { z } from "zod";

export const AutoscalingCapacityReviewInput = z.object({
  group_name: z.string().max(256).optional().describe("Auto Scaling group name filter"),
});

export type AutoscalingCapacityReviewParams = z.infer<typeof AutoscalingCapacityReviewInput>;
