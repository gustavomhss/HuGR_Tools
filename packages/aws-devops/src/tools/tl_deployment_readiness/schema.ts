import { z } from "zod";

export const DeploymentReadinessInput = z.object({
  pipeline_name: z.string().describe("Pipeline name"),
});

export type DeploymentReadinessParams = z.infer<typeof DeploymentReadinessInput>;
