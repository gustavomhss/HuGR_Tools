import { z } from "zod";

export const DeploymentGroupAuditInput = z.object({
  application_name: z.string().max(256).describe("CodeDeploy application name"),
  deployment_group_name: z.string().max(256).optional().describe("Specific deployment group (optional, lists all if omitted)"),
});

export type DeploymentGroupAuditParams = z.infer<typeof DeploymentGroupAuditInput>;
