import { z } from "zod";

export const BgpAnomalyInvestigationInput = z.object({
  asn: z.number().describe(
    "Autonomous System Number (ASN) of the transit provider or network under investigation (e.g. 13335 for Cloudflare)",
  ),
  date_range: z.string().max(1024).optional().default("1d").describe(
    "Time window for routing data retrieval. Accepted values: '1d', '7d', '14d', '28d'",
  ),
  org_prefixes: z.array(z.string().max(100)).optional().describe(
    "List of the organization's own IP prefixes in CIDR notation (e.g. ['203.0.113.0/24']) for direct address space impact assessment",
  ),
}).strict();

export type BgpAnomalyInvestigationParams = z.infer<typeof BgpAnomalyInvestigationInput>;
