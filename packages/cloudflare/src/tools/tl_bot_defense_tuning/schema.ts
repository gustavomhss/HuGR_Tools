import { z } from "zod";

export const BotDefenseTuningInput = z.object({
  zone_id: z.string().describe(
    "The Cloudflare Zone ID to retrieve bot management configuration for",
  ),
  account_id: z.string().describe(
    "The Cloudflare Account ID used to query Turnstile widget configurations",
  ),
  sitekey: z.string().optional().describe(
    "Specific Turnstile widget sitekey for detailed configuration retrieval; if omitted, the first widget returned from the list is used",
  ),
}).strict();

export type BotDefenseTuningParams = z.infer<typeof BotDefenseTuningInput>;
