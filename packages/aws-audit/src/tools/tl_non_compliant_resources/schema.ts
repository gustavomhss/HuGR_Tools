import { z } from "zod";
export const NonCompliantResourcesInput = z.object({ rule_name: z.string().max(256).optional().describe("Filter by Config rule name"), limit: z.number().optional().describe("Max results (default 50)") });
export type NonCompliantResourcesParams = z.infer<typeof NonCompliantResourcesInput>;
