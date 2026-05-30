import { z } from "zod";

export const DnsIncidentTriageInput = z.object({
  domain: z.string().max(1024).describe(
    "Affected domain name from the incident alert (e.g., example.com) used to resolve the Cloudflare zone",
  ),
  account_id: z.string().max(1024).describe(
    "Cloudflare account ID used to scope the DNS firewall cluster lookup for this domain",
  ),
  incident_type: z.string().max(1024).optional().default("resolution_failure").describe(
    "Type of DNS incident context to prioritize triage path: resolution_failure, sync_failure, or degradation",
  ),
  record_types: z.array(z.string().max(100)).optional().default(["A", "AAAA", "MX"]).describe(
    'DNS record types to verify during record integrity check (e.g., ["A","AAAA","MX"]); empty array checks all types',
  ),
}).strict();

export type DnsIncidentTriageParams = z.infer<typeof DnsIncidentTriageInput>;
