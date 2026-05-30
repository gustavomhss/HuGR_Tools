import { z } from "zod";

export const AccountSecurityInvestigationInput = z.object({
  account_id: z.string().max(1024).describe(
    "Cloudflare account ID for the account under security investigation"
  ),
  event_time_start: z.string().max(1024).describe(
    "ISO 8601 timestamp marking the start of the security event window (e.g., 2024-01-15T10:00:00Z)"
  ),
  event_time_end: z.string().max(1024).optional().describe(
    "ISO 8601 timestamp marking the end of the security event window. Defaults to current time if not provided."
  ),
  token_prefix: z.string().max(1024).optional().describe(
    "Known prefix of the potentially compromised token as reported by an external security scanner (e.g., first 6 characters of the token value)"
  ),
  actor_ip: z.string().max(1024).optional().describe(
    "IP address flagged in a SIEM alert to filter audit log entries by the acting source IP address"
  ),
}).strict();

export type AccountSecurityInvestigationParams = z.infer<typeof AccountSecurityInvestigationInput>;
