import { z } from "zod";

export const DeploymentFailureTriageInput = z.object({
  project_id_or_name: z
    .string().max(256)
    .describe("The Vercel project ID or name to investigate for deployment failures in ERROR state"),
  team_id: z
    .string().max(1024)
    .optional()
    .describe("Team ID to scope all API requests to a specific Vercel team"),
  limit: z
    .number()
    .optional()
    .default(5)
    .describe("Maximum number of recent ERROR-state deployments to retrieve from the list"),
}).strict();

export type DeploymentFailureTriageParams = z.infer<typeof DeploymentFailureTriageInput>;
