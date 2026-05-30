import { z } from "zod";

export const PhishingTakedownInput = z.object({
  account_id: z.string().max(1024).describe(
    "Cloudflare account ID scoping all brand protection and threat intelligence API calls"
  ),
  alert_id: z.string().max(1024).describe(
    "The brand protection alert ID identifying the typosquatted domain to investigate for takedown"
  ),
  scan_result_limit: z.number().optional().default(5).describe(
    "Maximum number of URL scan history results to retrieve when searching for prior scans of the flagged domain"
  ),
}).strict();

export type PhishingTakedownParams = z.infer<typeof PhishingTakedownInput>;
