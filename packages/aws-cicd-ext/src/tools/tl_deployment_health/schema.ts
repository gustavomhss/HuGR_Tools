import { z } from "zod";

export const DeploymentHealthInput = z.object({
  application_name: z.string().max(256).describe("CodeDeploy application name"),
  deployment_id: z.string().max(1024).optional().describe("Specific deployment ID (optional, lists recent if omitted)"),
});

export type DeploymentHealthParams = z.infer<typeof DeploymentHealthInput>;
