import { z } from "zod";

export const ThreatTriageInput = z.object({
  postfix_id: z.string().describe(
    "The Cloudflare email security postfix message ID of the suspicious email to investigate"
  ),
  url: z.string().optional().describe(
    "Explicit URL to investigate; if omitted, the first suspicious URL is extracted from the email message body detections"
  ),
  domain: z.string().optional().describe(
    "Sender domain to enrich with WHOIS intelligence; if omitted, extracted from the from address in the email message"
  ),
}).strict();

export type ThreatTriageParams = z.infer<typeof ThreatTriageInput>;
