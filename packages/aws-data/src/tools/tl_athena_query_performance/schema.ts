import { z } from "zod";

export const AthenaQueryPerformanceInput = z.object({
  workgroup: z.string().max(1024).optional().default("primary").describe("Workgroup name (default: primary)"),
  limit: z.number().optional().default(20).describe("Max query executions to return (default: 20)"),
});

export type AthenaQueryPerformanceParams = z.infer<typeof AthenaQueryPerformanceInput>;
