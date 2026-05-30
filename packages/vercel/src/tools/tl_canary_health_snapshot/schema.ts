import { z } from "zod";

export const CanaryHealthSnapshotInput = z.object({
  project_id_or_name: z
    .string().max(256)
    .describe(
      "The Vercel project ID or name for which to retrieve the canary health snapshot.",
    ),
  team_id: z
    .string().max(1024)
    .optional()
    .describe(
      "Vercel team ID to scope all API calls. Defaults to personal account if omitted.",
    ),
  deployment_limit: z
    .number()
    .optional()
    .default(10)
    .describe(
      "Maximum number of recent production deployments to retrieve when listing project deployments.",
    ),
  cursor: z.string().optional().describe(
    "Pagination cursor — opaque token from a prior truncated response's pagination.nextCursor",
  ),
}).strict();

export type CanaryHealthSnapshotParams = z.infer<typeof CanaryHealthSnapshotInput>;
