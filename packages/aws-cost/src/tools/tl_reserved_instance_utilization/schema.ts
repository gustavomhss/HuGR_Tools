import { z } from "zod";
export const ReservedInstanceUtilizationInput = z.object({
  months: z.number().optional().default(3).describe("Lookback months (default: 3)"),
});
export type ReservedInstanceUtilizationParams = z.infer<typeof ReservedInstanceUtilizationInput>;
