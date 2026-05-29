import { z } from "zod";

export const RfiScopingInput = z.object({
  account_id: z.string().describe(
    "Cloudflare account ID scoping all Cloudforce One API calls"
  ),
  threat_actor: z.string().describe(
    "Threat actor name or campaign identifier from external reporting to scope the intelligence request"
  ),
  industry_context: z.string().optional().describe(
    "Organization's industry sector for aligning risk priority of the intelligence request"
  ),
  intelligence_requirements: z.string().optional().describe(
    "Specific intelligence questions or PIR objectives the RFI must address"
  ),
  page_size: z.number().optional().default(25).describe(
    "Maximum number of results to retrieve per API call for events and open requests"
  ),
}).strict();

export type RfiScopingParams = z.infer<typeof RfiScopingInput>;
