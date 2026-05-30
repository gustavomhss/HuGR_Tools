import { z } from "zod";

export const AlertNoiseAuditInput = z.object({
  organization_slug: z.string().max(1024).describe(
    "Sentry organization slug or numeric ID that scopes all API calls for the alert noise audit",
  ),
  lookback_days: z.number().optional().default(30).describe(
    "Number of past days to include when counting incidents per alert rule; controls the analysis time window",
  ),
  top_n: z.number().optional().default(10).describe(
    "Maximum number of noisiest alert rules to include in the ranked output table",
  ),
  project_ids: z.array(z.string().max(100)).optional().default([]).describe(
    "Array of project slugs or IDs to filter alert rules by project scope; omit to include all projects",
  ),
}).strict();

export type AlertNoiseAuditParams = z.infer<typeof AlertNoiseAuditInput>;
