import { z } from "zod";

export const AlertPolicyAuditInput = z.object({
  account_ids: z
    .array(z.string().max(100))
    .optional()
    .describe(
      "List of specific account IDs to include in the audit. If omitted, all accessible accounts are audited.",
    ),
  alert_type_filter: z
    .array(z.string().max(100))
    .optional()
    .describe(
      "List of alert type identifiers to check coverage for (e.g. ['dos_attack_l7', 'health_check_status_notification']). If omitted, all alert types present in discovered policies are included.",
    ),
  destination_type: z
    .string().max(1024)
    .optional()
    .default("all")
    .describe(
      "Filter destination inventory to a specific type: 'webhook', 'pagerduty', or 'all'. Controls which destination sub-calls are executed per account.",
    ),
  history_days: z
    .number()
    .optional()
    .default(30)
    .describe(
      "Number of days of alert delivery history to analyze for silent failure detection. Valid range 1–90. Defaults to 30 days.",
    ),
}).strict();

export type AlertPolicyAuditParams = z.infer<typeof AlertPolicyAuditInput>;
