import { z } from "zod";

export const ConcurrencyCapacityPlannerInput = z.object({
  limit: z.number().optional().default(50).describe("Max functions to check (default: 50)"),
});

export type ConcurrencyCapacityPlannerParams = z.infer<typeof ConcurrencyCapacityPlannerInput>;
