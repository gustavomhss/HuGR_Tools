import { z } from "zod";

export const MonthlyCostBreakdownInput = z.object({
  months: z.number().optional().default(3).describe("Number of months to look back (default: 3)"),
  granularity: z.enum(["MONTHLY", "DAILY"]).optional().default("MONTHLY").describe("Time granularity"),
});

export type MonthlyCostBreakdownParams = z.infer<typeof MonthlyCostBreakdownInput>;
