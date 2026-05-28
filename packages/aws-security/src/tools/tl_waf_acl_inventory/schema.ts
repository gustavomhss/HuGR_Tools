import { z } from "zod";
export const WafAclInventoryInput = z.object({ scope: z.enum(["REGIONAL", "CLOUDFRONT"]).optional().describe("WAF scope (default REGIONAL)") });
export type WafAclInventoryParams = z.infer<typeof WafAclInventoryInput>;
