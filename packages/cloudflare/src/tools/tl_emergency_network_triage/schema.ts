import { z } from "zod";

export const EmergencyNetworkTriageInput = z.object({
  account_id: z.string().max(1024).describe(
    "Cloudflare account ID to scope the emergency triage investigation",
  ),
  alert_type: z.string().max(1024).optional().describe(
    "Type of alert triggering the triage: tunnel_failure, ddos_false_positive, or bgp_abuse",
  ),
  tunnel_id: z.string().max(1024).optional().describe(
    "Specific IPsec or GRE tunnel identifier from the alert notification to focus the investigation",
  ),
  prefix_cidr: z.string().max(1024).optional().describe(
    "Affected IP prefix or CIDR range from a DDoS or BGP abuse alert, e.g. 192.0.2.0/24",
  ),
}).strict();

export type EmergencyNetworkTriageParams = z.infer<typeof EmergencyNetworkTriageInput>;
