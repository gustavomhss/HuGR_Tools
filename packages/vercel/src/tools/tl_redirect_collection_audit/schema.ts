import { z } from "zod";

export const RedirectCollectionAuditInput = z.object({
  project_id: z
    .string().max(1024)
    .describe(
      "Project ID (required). Bulk redirects are scoped per project in the Vercel API.",
    ),
  team_id: z
    .string().max(1024)
    .optional()
    .describe(
      "Team ID or slug to scope the redirect audit. If omitted, the personal Vercel account is used.",
    ),
  limit: z
    .number()
    .optional()
    .default(100)
    .describe(
      "Maximum number of bulk redirects to retrieve per API page. Controls pagination batch size.",
    ),
  status_filter: z
    .number()
    .optional()
    .describe(
      "Filter results by HTTP redirect status code (e.g., 301, 302, 307, 308). If omitted, all status codes are included.",
    ),
  expected_count: z
    .number()
    .optional()
    .describe(
      "Expected total redirect count for reconciliation mode. When provided, output flags any mismatch between this value and the API-reported count.",
    ),
}).strict();

export type RedirectCollectionAuditParams = z.infer<typeof RedirectCollectionAuditInput>;
