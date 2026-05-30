import { z } from "zod";

export const WafRuleInvestigationInput = z.object({
  zone_id: z.string().max(1024).describe(
    "Cloudflare Zone identifier for the domain whose managed WAF rules are under investigation"
  ),
  package_id: z.string().max(1024).optional().describe(
    "WAF package ID to focus rule group investigation; auto-selected from first listed package when omitted"
  ),
}).strict();

export type WafRuleInvestigationParams = z.infer<typeof WafRuleInvestigationInput>;
