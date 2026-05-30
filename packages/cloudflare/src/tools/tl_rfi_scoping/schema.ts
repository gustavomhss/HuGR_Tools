import { z } from "zod";

export const RfiScopingInput = z.object({
  account_id: z.string().max(1024).describe(
    "Cloudflare account ID scoping all Cloudforce One API calls"
  ),
  threat_actor: z.string().max(1024).describe(
    "Threat actor name or campaign identifier from external reporting to scope the intelligence request"
  ),
  industry_context: z.string().max(10000).optional().describe(
    "Organization's industry sector for aligning risk priority of the intelligence request"
  ),
  intelligence_requirements: z.string().max(1024).optional().describe(
    "Specific intelligence questions or PIR objectives the RFI must address"
  ),
  page_size: z.number().optional().default(25).describe(
    "Maximum number of results to retrieve per API call for events and open requests"
  ),
}).strict();

export type RfiScopingParams = z.infer<typeof RfiScopingInput>;
