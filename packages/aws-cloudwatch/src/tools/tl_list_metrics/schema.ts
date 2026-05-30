import { z } from "zod";

export const ListMetricsInput = z.object({
  namespace: z.string().max(256).optional().describe("CloudWatch namespace (e.g., AWS/EC2, AWS/Lambda)"),
  metric_name: z.string().max(256).optional().describe("Filter by metric name"),
  limit: z.number().optional().default(50).describe("Max metrics to return (default: 50)"),
});

export type ListMetricsParams = z.infer<typeof ListMetricsInput>;
