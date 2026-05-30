import { z } from "zod";

export const IdentityAttributionAuditInput = z.object({
  organization_slug: z
    .string().max(1024)
    .describe("The Sentry organization slug or ID used to scope all API calls in this audit"),
  member_email: z
    .string().max(320)
    .optional()
    .describe(
      "Filter audit to a specific member by email address for targeted offboarding cleanup investigation",
    ),
  integration_provider: z
    .string().max(1024)
    .optional()
    .describe(
      "Filter integrations by provider slug (e.g., github, slack, jira) to narrow audit to a single identity provider",
    ),
  include_pending: z
    .boolean()
    .optional()
    .default(false)
    .describe(
      "Include members with pending invitation status in the member roster when computing coverage delta",
    ),
}).strict();

export type IdentityAttributionAuditParams = z.infer<typeof IdentityAttributionAuditInput>;
