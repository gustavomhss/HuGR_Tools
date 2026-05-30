import { z } from "zod";
export const ConfigRuleRemediationInput = z.object({ rule_name: z.string().max(256).describe("AWS Config rule name to check remediation") });
export type ConfigRuleRemediationParams = z.infer<typeof ConfigRuleRemediationInput>;
