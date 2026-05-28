import { z } from "zod";

export const GetMetricDataInput = z.object({
  namespace: z.string().describe("CloudWatch namespace (e.g., AWS/EC2, AWS/Lambda)"),
  metric_name: z.string().describe("Metric name (e.g., CPUUtilization, Invocations)"),
  dimensions: z.array(z.object({
    name: z.string(),
    value: z.string(),
  })).optional().describe("Metric dimensions (e.g., [{name: 'FunctionName', value: 'my-func'}])"),
  stat: z.enum(["Average", "Sum", "Minimum", "Maximum", "SampleCount"]).optional().default("Average").describe("Statistic (default: Average)"),
  period: z.number().optional().default(300).describe("Period in seconds (default: 300)"),
  hours: z.number().optional().default(3).describe("Lookback hours (default: 3)"),
});

export type GetMetricDataParams = z.infer<typeof GetMetricDataInput>;
