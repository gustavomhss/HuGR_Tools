import { z } from "zod";

export const DashboardTemplateAuditInput = z.object({
  organization_slug: z.string().max(1024).describe(
    "The Sentry organization slug used to scope all API calls for dashboards, projects, and saved Discover queries.",
  ),
  template_name_filter: z.string().max(4096).optional().describe(
    "Substring to match against dashboard titles to identify template candidates. Case-insensitive client-side filter applied to the dashboard list response.",
  ),
  dashboard_id: z.string().max(1024).optional().describe(
    "Specific dashboard ID to audit directly. When provided, skips template name matching and fetches this dashboard immediately for GET_ONE call.",
  ),
  project_filter: z.string().max(4096).optional().describe(
    "Substring to filter the available projects list by name or slug. Case-insensitive client-side filter for scoping output.",
  ),
}).strict();

export type DashboardTemplateAuditParams = z.infer<typeof DashboardTemplateAuditInput>;
