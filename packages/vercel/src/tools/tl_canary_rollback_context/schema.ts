import { z } from "zod";

export const CanaryRollbackContextInput = z.object({
  project_id_or_name: z
    .string()
    .describe(
      "The Vercel project ID or name that is currently running a canary rolling release",
    ),
  team_id: z
    .string()
    .optional()
    .describe("The Vercel team ID to scope the request to a specific team account"),
  deployment_limit: z
    .number()
    .optional()
    .default(20)
    .describe(
      "Maximum number of recent READY production deployments to scan when locating the pre-canary stable deployment",
    ),
}).strict();

export type CanaryRollbackContextParams = z.infer<typeof CanaryRollbackContextInput>;
