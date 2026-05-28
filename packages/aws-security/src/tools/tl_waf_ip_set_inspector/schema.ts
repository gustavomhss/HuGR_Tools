import { z } from "zod";
export const WafIpSetInspectorInput = z.object({ scope: z.enum(["REGIONAL", "CLOUDFRONT"]).optional().describe("WAF scope (default REGIONAL)") });
export type WafIpSetInspectorParams = z.infer<typeof WafIpSetInspectorInput>;
