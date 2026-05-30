import { z } from "zod";

export const CampaignIocInvestigationInput = z.object({
  account_id: z.string().max(1024).describe(
    "Cloudflare account ID scoping all Cloudforce One and Intel API calls"
  ),
  event_id: z.string().max(1024).describe(
    "Cloudforce One campaign event ID to investigate for IOC extraction and enrichment"
  ),
  max_domain_iocs: z.number().optional().default(10).describe(
    "Maximum number of domain IOCs to enrich to prevent rate limiting on large campaigns"
  ),
  max_ip_iocs: z.number().optional().default(10).describe(
    "Maximum number of IP IOCs to enrich to prevent rate limiting on large campaigns"
  ),
}).strict();

export type CampaignIocInvestigationParams = z.infer<typeof CampaignIocInvestigationInput>;
