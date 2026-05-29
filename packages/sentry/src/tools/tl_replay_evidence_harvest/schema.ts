import { z } from "zod";

export const ReplayEvidenceHarvestInput = z.object({
  organization_slug: z
    .string()
    .describe("The Sentry organization slug used to scope all API calls for this tool"),
  project_slug: z
    .string()
    .describe("The project slug identifying the application to search session replays within"),
  user_email: z
    .string()
    .optional()
    .describe(
      "Customer email address to filter session replays by user identity for targeted lookup",
    ),
  replay_id: z
    .string()
    .optional()
    .describe(
      "Specific replay ID to retrieve directly, bypassing the replay search list step entirely",
    ),
  environment: z
    .string()
    .optional()
    .describe(
      "Deployment environment to scope replay search results (e.g., production, staging)",
    ),
  start_time: z
    .string()
    .optional()
    .describe(
      "Start of the time window for replay search in ISO 8601 format (e.g., 2024-01-15T00:00:00Z)",
    ),
  end_time: z
    .string()
    .optional()
    .describe(
      "End of the time window for replay search in ISO 8601 format (e.g., 2024-01-15T23:59:59Z)",
    ),
  limit: z
    .number()
    .optional()
    .default(5)
    .describe(
      "Maximum number of replays to return from the search list before selecting the target replay",
    ),
}).strict();

export type ReplayEvidenceHarvestParams = z.infer<typeof ReplayEvidenceHarvestInput>;
