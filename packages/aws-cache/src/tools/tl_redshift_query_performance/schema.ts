import { z } from "zod";
export const RedshiftQueryPerformanceInput = z.object({
  limit: z.number().optional().default(20).describe("Max reserved nodes (default: 20)"),
});
export type RedshiftQueryPerformanceParams = z.infer<typeof RedshiftQueryPerformanceInput>;
