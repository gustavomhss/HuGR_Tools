import { z } from "zod";

export const FlagStaleAuditInput = z.object({
  team_id: z
    .string().max(1024)
    .describe(
      "Vercel team ID used to scope all project and feature flag API calls to the correct organization.",
    ),
  stale_days_threshold: z
    .number()
    .optional()
    .default(90)
    .describe(
      "Number of days a flag must be older than (from createdAt) to be considered stale. Flags exceeding this age are flagged as cleanup candidates.",
    ),
  project_ids: z
    .array(z.string().max(100))
    .nullable()
    .default(null)
    .describe(
      "Optional list of project IDs to restrict the audit to specific projects. If omitted, all team projects are scanned up to project_limit.",
    ),
  include_disabled: z
    .boolean()
    .optional()
    .default(false)
    .describe(
      "When true, include disabled feature flags in the stale candidates list. Defaults to false to audit only currently enabled flags.",
    ),
  project_limit: z
    .number()
    .optional()
    .default(100)
    .describe(
      "Maximum number of projects to scan in one invocation. Caps API call volume on large teams with many projects.",
    ),
}).strict();

export type FlagStaleAuditParams = z.infer<typeof FlagStaleAuditInput>;
