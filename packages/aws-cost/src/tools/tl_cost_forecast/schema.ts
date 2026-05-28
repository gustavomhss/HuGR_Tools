import { z } from "zod";
export const CostForecastInput = z.object({
  forecast_days: z.number().optional().default(30).describe("Days to forecast (default: 30)"),
  granularity: z.enum(["MONTHLY", "DAILY"]).optional().default("MONTHLY").describe("Granularity"),
});
export type CostForecastParams = z.infer<typeof CostForecastInput>;
