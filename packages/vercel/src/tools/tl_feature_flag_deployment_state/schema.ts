import { z } from "zod";

export const FeatureFlagDeploymentStateInput = z.object({
  project_id_or_name: z
    .string().max(256)
    .describe("Vercel project ID or name to fetch feature flags and project metadata for"),
  deployment_id: z
    .string().max(1024)
    .describe("Deployment ID or URL to compare feature flag runtime state against"),
  flag_id_or_slug: z
    .string().max(1024)
    .optional()
    .describe(
      "Specific feature flag ID or slug to drill into for detailed inspection including rules and description. If omitted, all project flags are compared.",
    ),
  team_id: z
    .string().max(1024)
    .optional()
    .describe(
      "Team ID to scope all requests to a specific Vercel team. Uses personal account scope if omitted.",
    ),
}).strict();

export type FeatureFlagDeploymentStateParams = z.infer<typeof FeatureFlagDeploymentStateInput>;
