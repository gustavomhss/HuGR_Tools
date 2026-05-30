import { z } from "zod";

export const FirewallEffectivenessAuditInput = z.object({
  account_id: z.string().max(1024).describe(
    "Cloudflare account identifier owning the DNS firewall cluster to audit",
  ),
  dns_firewall_id: z.string().max(1024).describe(
    "DNS Firewall cluster identifier to audit for configuration and effectiveness",
  ),
  since: z.string().max(1024).optional().describe(
    "Start of analytics time window in ISO 8601 format (e.g. 2024-01-01T00:00:00Z). Defaults to 24 hours ago if omitted.",
  ),
  until: z.string().max(1024).optional().describe(
    "End of analytics time window in ISO 8601 format (e.g. 2024-01-02T00:00:00Z). Defaults to current time if omitted.",
  ),
}).strict();

export type FirewallEffectivenessAuditParams = z.infer<typeof FirewallEffectivenessAuditInput>;
