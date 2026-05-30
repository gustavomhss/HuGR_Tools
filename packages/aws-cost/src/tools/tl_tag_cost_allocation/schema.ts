import { z } from "zod";
export const TagCostAllocationInput = z.object({
  tag_key: z.string().max(1024).optional().default("Environment").describe("Tag key to group by (default: Environment)"),
  months: z.number().optional().default(1).describe("Lookback months (default: 1)"),
});
export type TagCostAllocationParams = z.infer<typeof TagCostAllocationInput>;
