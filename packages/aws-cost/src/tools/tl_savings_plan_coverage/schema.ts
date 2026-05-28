import { z } from "zod";
export const SavingsPlanCoverageInput = z.object({
  months: z.number().optional().default(1).describe("Lookback months (default: 1)"),
});
export type SavingsPlanCoverageParams = z.infer<typeof SavingsPlanCoverageInput>;
