import { z } from "zod";

export const GatewayRuleAuditInput = z.object({
  account_id: z.string().max(1024).describe(
    "Cloudflare account identifier scoping all Gateway rule and list lookups",
  ),
  policy_reference: z.string().max(1024).optional().describe(
    "Optional security policy document reference or name used to annotate compliance comparison in the audit report output",
  ),
}).strict();

export type GatewayRuleAuditParams = z.infer<typeof GatewayRuleAuditInput>;
