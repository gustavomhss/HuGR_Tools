import { z } from "zod";

export const ExternalLinkGovernanceInput = z.object({
  organization_slug: z
    .string()
    .describe(
      "The organization slug or ID used to scope all API calls to the correct Sentry organization",
    ),
  query: z
    .string()
    .optional()
    .default("is:unresolved")
    .describe(
      "Sentry search syntax to filter issues for auditing (e.g., 'is:unresolved priority:high')",
    ),
  project: z
    .string()
    .optional()
    .describe("Project slug to restrict the audit to a single project's issues"),
  limit: z
    .number()
    .optional()
    .default(25)
    .describe(
      "Maximum number of issues to include in the audit. Higher values increase API call count linearly.",
    ),
}).strict();

export type ExternalLinkGovernanceParams = z.infer<typeof ExternalLinkGovernanceInput>;
