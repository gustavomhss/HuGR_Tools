import { z } from "zod";

export const EmrStepFailureTriageInput = z.object({
  cluster_id: z.string().max(1024).describe("EMR cluster ID (e.g., j-XXXXX)"),
  limit: z.number().optional().default(20).describe("Max steps to return (default: 20)"),
});

export type EmrStepFailureTriageParams = z.infer<typeof EmrStepFailureTriageInput>;
