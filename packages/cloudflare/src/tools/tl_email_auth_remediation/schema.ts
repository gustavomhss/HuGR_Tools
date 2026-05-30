import { z } from "zod";

export const EmailAuthRemediationInput = z.object({
  domain_name: z.string().max(256).describe(
    "The domain name experiencing email authentication failures (e.g., example.com). Used to look up the Cloudflare zone and retrieve associated DNS records."
  ),
  auth_failure_report: z.string().max(1024).optional().default("").describe(
    "Optional email authentication test report describing specific SPF, DKIM, or DMARC failures observed. Used as context for targeted analysis but does not alter API calls."
  ),
}).strict();

export type EmailAuthRemediationParams = z.infer<typeof EmailAuthRemediationInput>;
