import { z } from "zod";

export const ZoneReadinessCheckInput = z.object({
  domain_name: z.string().describe(
    "Domain name of the newly onboarded zone to verify (e.g., example.com)"
  ),
  account_id: z.string().optional().describe(
    "Cloudflare account ID to scope zone lookup and avoid ambiguity across multiple accounts"
  ),
  required_records: z
    .array(z.object({ type: z.string(), name: z.string() }))
    .optional()
    .describe(
      "Checklist of required DNS record specifications as objects with type and name fields (e.g., [{type:'MX',name:'@'},{type:'TXT',name:'_dmarc'}])"
    ),
}).strict();

export type ZoneReadinessCheckParams = z.infer<typeof ZoneReadinessCheckInput>;
