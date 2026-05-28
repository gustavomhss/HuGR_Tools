import { z } from "zod";
export const ServiceCostTrendInput = z.object({
  service: z.string().optional().describe("Filter to specific AWS service"),
  months: z.number().optional().default(6).describe("Lookback months (default: 6)"),
});
export type ServiceCostTrendParams = z.infer<typeof ServiceCostTrendInput>;
