import { z } from "zod";
export const RemediationStatusInput = z.object({ rule_name: z.string().max(256).describe("AWS Config rule name"), limit: z.number().optional().describe("Max results (default 25)") });
export type RemediationStatusParams = z.infer<typeof RemediationStatusInput>;
