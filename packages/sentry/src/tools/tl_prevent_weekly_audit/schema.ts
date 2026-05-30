import { z } from "zod";

export const PreventWeeklyAuditInput = z.object({
  organization_slug: z.string().max(1024).describe(
    "The Sentry organization ID or slug that owns the Prevent repositories to audit.",
  ),
  owner: z.string().max(1024).nullable().default(null).describe(
    "VCS owner slug (e.g., GitHub org name) to scope the audit to a single owner. If omitted, all owners are swept.",
  ),
  sla_threshold_days: z.number().optional().default(7).describe(
    "Override the default SLA threshold in days for CRITICAL findings. Findings older than this value are flagged as SLA-breached. Defaults to 7.",
  ),
}).strict();

export type PreventWeeklyAuditParams = z.infer<typeof PreventWeeklyAuditInput>;
