import { z } from "zod";

export const BatchIntelligenceEnrichmentInput = z.object({
  mode: z.enum(["ioc_enrichment", "brand_monitoring"]).describe(
    "Operation mode: 'ioc_enrichment' for batch IP/domain indicator processing or 'brand_monitoring' for false positive pattern analysis"
  ),
  indicators: z.array(z.string().max(100)).optional().default([]).describe(
    "List of IP addresses and domain names to enrich and classify — required when mode is 'ioc_enrichment'"
  ),
  start_time: z.string().max(1024).optional().describe(
    "ISO 8601 timestamp for the start of the brand monitoring alert window — required when mode is 'brand_monitoring'"
  ),
  end_time: z.string().max(1024).optional().describe(
    "ISO 8601 timestamp for the end of the brand monitoring alert window — required when mode is 'brand_monitoring'"
  ),
  page_size: z.number().optional().default(50).describe(
    "Maximum number of events and alerts to retrieve per page from Cloudforce One and Brand Protection endpoints"
  ),
}).strict();

export type BatchIntelligenceEnrichmentParams = z.infer<typeof BatchIntelligenceEnrichmentInput>;
