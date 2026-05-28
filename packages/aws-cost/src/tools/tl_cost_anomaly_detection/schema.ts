import { z } from "zod";

export const CostAnomalyDetectionInput = z.object({
  limit: z.number().optional().default(20).describe("Max anomalies to return (default: 20)"),
});

export type CostAnomalyDetectionParams = z.infer<typeof CostAnomalyDetectionInput>;
