import { z } from "zod";

export const PcapTrafficInvestigationInput = z.object({
  account_id: z.string().max(1024).describe(
    "Cloudflare account ID scoping all Magic Transit and PCAP API calls"
  ),
  tunnel_name_filter: z.string().max(4096).nullable().optional().default(null).describe(
    "Partial tunnel name or region keyword to narrow the list of affected GRE tunnels returned in the investigation"
  ),
  site_id: z.string().max(1024).nullable().optional().default(null).describe(
    "Override site ID to skip auto-resolution from tunnel data — use when the affected site is already known"
  ),
  pcap_id: z.string().max(1024).nullable().optional().default(null).describe(
    "Specific PCAP capture ID to retrieve full details for — overrides auto-selection of the most recent capture"
  ),
}).strict();

export type PcapTrafficInvestigationParams = z.infer<typeof PcapTrafficInvestigationInput>;
