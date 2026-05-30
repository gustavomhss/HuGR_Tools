import { z } from "zod";

export const DiscoverQueryValidatorInput = z.object({
  organization_slug: z
    .string().max(1024)
    .describe(
      "The organization slug used to scope all API requests to the correct Sentry organization",
    ),
  query_name_filter: z
    .string().max(4096)
    .optional()
    .describe(
      "Case-insensitive keyword to filter saved Discover queries by name (e.g., 'release', 'session', 'error'). If omitted, all saved queries are evaluated up to the first 10 by recency.",
    ),
  fields_to_validate: z
    .array(z.string().max(100))
    .optional()
    .describe(
      "List of field names that must appear in each saved query's fields array for coverage validation (e.g., ['release', 'user.id', 'session.status']). If omitted, field coverage is reported as 100%.",
    ),
  project_slugs: z
    .array(z.string().max(100))
    .optional()
    .describe(
      "Specific project slugs to scope query selection. If provided, only saved queries that reference at least one of these projects are validated. If omitted, all matching queries are included.",
    ),
}).strict();

export type DiscoverQueryValidatorParams = z.infer<typeof DiscoverQueryValidatorInput>;
