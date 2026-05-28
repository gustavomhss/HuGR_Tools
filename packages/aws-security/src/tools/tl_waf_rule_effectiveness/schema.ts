import { z } from "zod";
export const WafRuleEffectivenessInput = z.object({ acl_name: z.string().describe("Web ACL name"), acl_id: z.string().describe("Web ACL ID"), scope: z.enum(["REGIONAL", "CLOUDFRONT"]).optional().describe("WAF scope (default REGIONAL)") });
export type WafRuleEffectivenessParams = z.infer<typeof WafRuleEffectivenessInput>;
