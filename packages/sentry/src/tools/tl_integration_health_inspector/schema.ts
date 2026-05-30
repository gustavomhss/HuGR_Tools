import { z } from "zod";

export const IntegrationHealthInspectorInput = z.object({
  organization_slug: z
    .string().max(1024)
    .describe(
      "The Sentry organization slug used to scope all integration health queries (e.g., 'my-company')",
    ),
  provider_name: z
    .string().max(256)
    .optional()
    .describe(
      "Integration provider key to filter results by (e.g., 'pagerduty', 'jira', 'github', 'slack', 'gitlab'). When omitted, all installed integrations are returned.",
    ),
  integration_id: z
    .string().max(1024)
    .optional()
    .describe(
      "The specific integration ID to retrieve full authentication state and configuration details. When omitted, the first integration matching provider_name filter from the list is used.",
    ),
}).strict();

export type IntegrationHealthInspectorParams = z.infer<typeof IntegrationHealthInspectorInput>;
