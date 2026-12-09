import { z } from "zod";
import { CorrelateInput } from "@hugr-datadog/shared/incident/protocol";

export const DeployRegressionReportInput = z.object({
  organization_slug: z
    .string().max(1024)
    .describe(
      "The Sentry organization slug (or numeric ID) used to scope all API requests to the correct organization.",
    ),
  version: z
    .string().max(256)
    .describe(
      "The release version string to analyze for regressions (e.g., v1.5.0 or 1.0.0+abc123). Must match the version registered in Sentry.",
    ),
  environment: z
    .string().max(256)
    .optional()
    .describe(
      "Deployment environment name to filter deploy records and issues (e.g., production, staging).",
    ),
  project_slug: z
    .string().max(1024)
    .optional()
    .describe(
      "Project slug to scope issue queries to a single project within the organization.",
    ),
  issue_limit: z
    .number()
    .optional()
    .default(20)
    .describe(
      "Maximum number of regression issues to include in the ranked output list.",
    ),
  correlate: CorrelateInput.optional().describe(
    "Cross-system join: Cloudflare zone/host and Datadog service to measure edge 5xx and APM error rate before vs after the deploy, plus $ rates for impact. Omit to run Sentry-only with an explicit confidence penalty.",
  ),
}).strict();

export type DeployRegressionReportParams = z.infer<
  typeof DeployRegressionReportInput
>;
