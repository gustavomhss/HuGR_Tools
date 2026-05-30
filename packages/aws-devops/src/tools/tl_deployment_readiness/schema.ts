import { z } from "zod";

export const DeploymentReadinessInput = z.object({
  pipeline_name: z.string().max(256).describe("Pipeline name"),
});

export type DeploymentReadinessParams = z.infer<typeof DeploymentReadinessInput>;
