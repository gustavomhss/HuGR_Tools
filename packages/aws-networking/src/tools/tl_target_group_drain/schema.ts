import { z } from "zod";

export const TargetGroupDrainInput = z.object({
  target_group_arn: z.string().describe("Target group ARN to inspect"),
});

export type TargetGroupDrainParams = z.infer<typeof TargetGroupDrainInput>;
