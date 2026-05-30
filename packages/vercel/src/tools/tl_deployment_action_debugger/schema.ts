import { z } from "zod";

export const DeploymentActionDebuggerInput = z.object({
  integration_configuration_id: z.string().max(1024).describe(
    "The integration configuration ID of the marketplace installation whose deployment actions are being debugged",
  ),
  deployment_id: z.string().max(1024).optional().describe(
    "Specific Vercel deployment ID to investigate; if omitted, the most recent failed action's deploymentId from c1 is used",
  ),
  team_id: z.string().max(1024).optional().describe(
    "Vercel team ID to scope all API requests to a specific team account",
  ),
  limit: z.number().optional().default(20).describe(
    "Maximum number of deployment actions to retrieve from the installation's deployment-actions endpoint",
  ),
}).strict();

export type DeploymentActionDebuggerParams = z.infer<typeof DeploymentActionDebuggerInput>;
