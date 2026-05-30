import { z } from "zod";

export const IdentityIncidentTriageInput = z.object({
  account_id: z.string().max(1024).describe(
    "The Cloudflare account ID to diagnose identity infrastructure for",
  ),
  incident_type: z.string().max(1024).optional().default("all").describe(
    "Type of identity incident to focus triage on: 'sso_outage', 'token_expiration', 'scim_sync_failure', or 'all' for full diagnosis across all incident types",
  ),
  token_expiry_days: z.number().optional().default(30).describe(
    "Number of days ahead to flag service tokens as expiring soon (e.g., 30 flags tokens expiring within the next 30 days)",
  ),
  auth_log_limit: z.number().optional().default(25).describe(
    "Maximum number of recent authentication log entries to retrieve for failure timeline analysis",
  ),
}).strict();

export type IdentityIncidentTriageParams = z.infer<typeof IdentityIncidentTriageInput>;
