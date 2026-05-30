import { z } from "zod";

export const MetricAnomalyCheckInput = z.object({
  namespace: z.string().max(256).describe("CloudWatch namespace (e.g., AWS/EC2, AWS/Lambda)"),
  metric_name: z.string().max(256).describe("Metric name (e.g., CPUUtilization, Errors)"),
  dimensions: z.array(z.object({
    name: z.string().max(256),
    value: z.string().max(1024),
  })).optional().describe("Metric dimensions"),
  baseline_hours: z.number().optional().default(24).describe("Baseline period in hours (default: 24)"),
  recent_hours: z.number().optional().default(1).describe("Recent period to compare (default: 1)"),
  deviation_threshold: z.number().optional().default(2.0).describe("Standard deviations for anomaly (default: 2.0)"),
});

export type MetricAnomalyCheckParams = z.infer<typeof MetricAnomalyCheckInput>;
