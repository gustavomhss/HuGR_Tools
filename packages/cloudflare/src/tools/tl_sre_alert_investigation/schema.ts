import { z } from "zod";

export const SreAlertInvestigationInput = z.object({
  account_id: z.string().max(1024).describe(
    "Cloudflare account ID under which notification policies and alerting resources are scoped",
  ),
  policy_id: z.string().max(1024).describe(
    "The ID of the notification policy associated with the firing alert to investigate",
  ),
  zone_id: z.string().max(1024).nullable().optional().describe(
    "Cloudflare zone identifier for verifying zone health and checking logpush job delivery status. Required for log pipeline investigation mode.",
  ),
  history_since: z.string().max(1024).nullable().optional().describe(
    "ISO 8601 datetime string specifying the start of the alert history query window. Defaults to 24 hours ago when not provided.",
  ),
  history_before: z.string().max(1024).nullable().optional().describe(
    "ISO 8601 datetime string specifying the end of the alert history query window. Defaults to current time when not provided.",
  ),
}).strict();

export type SreAlertInvestigationParams = z.infer<typeof SreAlertInvestigationInput>;
