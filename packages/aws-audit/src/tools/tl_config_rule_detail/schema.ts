import { z } from "zod";
export const ConfigRuleDetailInput = z.object({ rule_name: z.string().max(256).describe("AWS Config rule name") });
export type ConfigRuleDetailParams = z.infer<typeof ConfigRuleDetailInput>;
