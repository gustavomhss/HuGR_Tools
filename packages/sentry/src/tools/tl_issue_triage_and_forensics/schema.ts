import { z } from "zod";
import { CorrelateInput } from "@hugr-datadog/shared/incident/protocol";

export const IssueTriageAndForensicsInput = z.object({
  organization_slug: z
    .string().max(1024)
    .describe(
      "Sentry organization ID or slug that scopes all API calls for issue and event retrieval",
    ),
  issue_id: z
    .string().max(1024)
    .optional()
    .describe(
      "Sentry issue ID to retrieve directly; when provided, skips the issue list call and performs GET_ONE directly",
    ),
  project: z
    .string().max(1024)
    .optional()
    .describe(
      "Project ID or slug to scope the issue search to a specific service or application",
    ),
  query: z
    .string().max(4096)
    .optional()
    .default("is:unresolved")
    .describe(
      "Sentry search syntax query string to filter issues (e.g., is:unresolved level:error !has:assignee)",
    ),
  environment: z
    .string().max(256)
    .optional()
    .describe(
      "Deployment environment name to scope issue and event filtering (e.g., production, staging)",
    ),
  limit: z
    .number()
    .optional()
    .default(5)
    .describe(
      "Maximum number of issues to return from the initial list call; used in triage mode when issue_id is not provided",
    ),
  correlate: CorrelateInput.optional().describe(
    "Cross-system join: Cloudflare zone/host (RayID + edge 5xx) and Datadog service (APM errors + trace lookup), plus $ rates for impact. Omit to run Sentry-only with an explicit confidence penalty.",
  ),
}).strict();

export type IssueTriageAndForensicsParams = z.infer<typeof IssueTriageAndForensicsInput>;
