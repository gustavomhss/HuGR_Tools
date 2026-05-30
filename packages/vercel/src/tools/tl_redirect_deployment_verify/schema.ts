import { z } from "zod";

export const RedirectDeploymentVerifyInput = z.object({
  project_id: z.string().max(1024).describe(
    "Project ID (required). Bulk redirects are scoped per project in the Vercel API.",
  ),
  mode: z.enum(["baseline", "verify"]).describe(
    "Operation mode: 'baseline' captures current redirect count before a write operation; 'verify' computes delta against expected_count and returns go/no-go",
  ),
  expected_count: z.number().optional().describe(
    "Expected total redirect count after the operation; required when mode is 'verify' to compute the delta assertion and produce a verdict",
  ),
  team_id: z.string().max(1024).optional().describe(
    "Vercel team ID to scope the bulk redirect queries; defaults to personal account if omitted",
  ),
  limit: z.number().optional().default(100).describe(
    "Maximum number of redirect entries to retrieve per list page for sampling; controls pagination page size",
  ),
  cursor: z.string().optional().describe(
    "Pagination cursor — opaque token from a prior truncated response's pagination.nextCursor",
  ),
}).strict();

export type RedirectDeploymentVerifyParams = z.infer<typeof RedirectDeploymentVerifyInput>;
