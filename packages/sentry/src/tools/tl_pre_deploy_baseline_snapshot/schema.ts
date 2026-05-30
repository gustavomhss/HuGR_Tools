import { z } from "zod";

export const PreDeployBaselineSnapshotInput = z.object({
  organization_slug: z
    .string().max(1024)
    .describe("The Sentry organization slug scoping all API calls"),
  project_slugs: z
    .array(z.string().max(100))
    .describe(
      "Array of project slugs from the release manifest to baseline and cross-reference against Sentry projects",
    ),
  environment: z
    .string().max(256)
    .optional()
    .describe(
      "Deployment environment name to scope the issue baseline (e.g., production, staging)",
    ),
  issue_query: z
    .string().max(4096)
    .optional()
    .default("is:unresolved")
    .describe(
      "Sentry search syntax query string to filter issues included in the baseline capture",
    ),
}).strict();

export type PreDeployBaselineSnapshotParams = z.infer<typeof PreDeployBaselineSnapshotInput>;
