import { z } from "zod";

export const GetMetricStatisticsInput = z.object({
  namespace: z.string().describe("CloudWatch namespace (e.g., AWS/EC2, AWS/Lambda)"),
  metric_name: z.string().describe("Metric name (e.g., CPUUtilization)"),
  dimensions: z.array(z.object({
    name: z.string(),
    value: z.string(),
  })).optional().describe("Metric dimensions"),
  statistics: z.array(z.enum(["Average", "Sum", "Minimum", "Maximum", "SampleCount"]))
    .optional().default(["Average", "Minimum", "Maximum"]).describe("Statistics to retrieve"),
  period: z.number().optional().default(300).describe("Period in seconds (default: 300)"),
  hours: z.number().optional().default(6).describe("Lookback hours (default: 6)"),
});

export type GetMetricStatisticsParams = z.infer<typeof GetMetricStatisticsInput>;
