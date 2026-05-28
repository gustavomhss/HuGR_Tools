import { z } from "zod";

export const DeploymentHealthInput = z.object({
  application_name: z.string().describe("CodeDeploy application name"),
  deployment_id: z.string().optional().describe("Specific deployment ID (optional, lists recent if omitted)"),
});

export type DeploymentHealthParams = z.infer<typeof DeploymentHealthInput>;
