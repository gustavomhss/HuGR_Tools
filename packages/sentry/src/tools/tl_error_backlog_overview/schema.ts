import { z } from "zod";

export const ErrorBacklogOverviewInput = z.object({
  organization_slug: z
    .string().max(1024)
    .describe("The organization slug or ID used to scope all Sentry API requests for issue retrieval"),
  project: z
    .array(z.string().max(100))
    .optional()
    .describe("One or more project slugs to restrict the backlog query to specific projects only"),
  environment: z
    .string().max(256)
    .optional()
    .describe("Environment name (e.g., production, staging) to filter issues by deployment environment"),
  limit: z
    .number()
    .optional()
    .default(25)
    .describe("Maximum number of issues to return per priority tier (P1 and P2 each independently capped)"),
  staleness_days: z
    .number()
    .optional()
    .default(7)
    .describe("Number of days since lastSeen after which an issue is flagged as stale; used in client-side computation"),
}).strict();

export type ErrorBacklogOverviewParams = z.infer<typeof ErrorBacklogOverviewInput>;
