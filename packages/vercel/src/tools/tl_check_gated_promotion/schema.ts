import { z } from "zod";

export const CheckGatedPromotionInput = z.object({
  project_id: z
    .string().max(1024)
    .describe("The Vercel project ID or name to retrieve deployments for"),
  mode: z
    .string().max(256)
    .describe(
      "Operational mode: 'pre_promotion' to assess alias swap readiness, or 'pipeline_unblock' to diagnose a blocking CI check",
    ),
  deployment_id: z
    .string().max(1024)
    .optional()
    .describe(
      "Specific deployment ID to inspect directly, bypassing the deployment list step when the target deployment is already known",
    ),
  branch: z
    .string().max(1024)
    .optional()
    .default("main")
    .describe(
      "Git branch name to filter candidate deployments by when listing (e.g. main, feature/my-branch)",
    ),
  alias: z
    .string().max(256)
    .optional()
    .describe(
      "The production alias name to check against (e.g. my-project.vercel.app). Used in pre_promotion mode to determine whether the alias already points to this deployment",
    ),
  team_id: z
    .string().max(1024)
    .optional()
    .describe(
      "Vercel team ID to scope all API calls to a specific team account; omit to use the personal account",
    ),
}).strict();

export type CheckGatedPromotionParams = z.infer<typeof CheckGatedPromotionInput>;
