import { z } from "zod";

export const ScalingPolicyAnalyzerInput = z.object({
  auto_scaling_group_name: z.string().max(256).describe("Auto Scaling group name"),
});

export type ScalingPolicyAnalyzerParams = z.infer<typeof ScalingPolicyAnalyzerInput>;
