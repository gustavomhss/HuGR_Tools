import { z } from "zod";

export const DbMaintenanceForecastInput = z.object({
  limit: z.number().optional().default(50).describe("Max instances to check (default: 50)"),
});

export type DbMaintenanceForecastParams = z.infer<typeof DbMaintenanceForecastInput>;
