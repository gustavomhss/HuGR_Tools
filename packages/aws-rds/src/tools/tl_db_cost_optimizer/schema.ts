import { z } from "zod";

export const DbCostOptimizerInput = z.object({
  limit: z.number().optional().default(50).describe("Max instances to analyze (default: 50)"),
});

export type DbCostOptimizerParams = z.infer<typeof DbCostOptimizerInput>;
