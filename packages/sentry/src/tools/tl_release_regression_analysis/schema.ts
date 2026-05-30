import { z } from "zod";

export const ReleaseRegressionAnalysisInput = z.object({
  organization_slug: z
    .string().max(1024)
    .describe("The slug of the Sentry organization to query (e.g., 'my-org')"),
  version: z
    .string().max(256)
    .describe(
      "The release version string to analyze for regression (e.g., 'v1.2.3' or a commit SHA). Will be URL-encoded before use as path parameter.",
    ),
  project: z
    .string().max(1024)
    .nullable()
    .optional()
    .describe(
      "Filter issues and release context to a specific project slug. If omitted, all projects in the org are included.",
    ),
  environment: z
    .string().max(256)
    .nullable()
    .optional()
    .describe(
      "Filter issues to a specific deployment environment (e.g., 'production', 'staging'). If omitted, all environments are included.",
    ),
  limit: z
    .number()
    .optional()
    .default(25)
    .describe(
      "Maximum number of new issues to retrieve for the regression table. Applies to the Issue LIST call.",
    ),
}).strict();

export type ReleaseRegressionAnalysisParams = z.infer<typeof ReleaseRegressionAnalysisInput>;
