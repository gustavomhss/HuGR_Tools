import { z } from "zod";

export const MonitorEnvCoverageInput = z.object({
  organization_slug: z
    .string().max(1024)
    .describe(
      "The organization slug used to scope all API calls for monitor and environment lookup",
    ),
  target_environment: z
    .string().max(1024)
    .describe(
      "The environment name to check coverage gaps across all cron monitors (e.g., production, staging, canary)",
    ),
  project_slug: z
    .string().max(1024)
    .optional()
    .describe(
      "Filter monitor coverage check to a specific project slug; omit to check all projects in the organization",
    ),
}).strict();

export type MonitorEnvCoverageParams = z.infer<typeof MonitorEnvCoverageInput>;
