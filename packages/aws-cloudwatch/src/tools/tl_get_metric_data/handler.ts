import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsCloudWatchProvider } from "../../adapter/client.js";
import type { GetMetricDataParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError, validateRequiredString } from "../../formatter/errors.js";
import { GetMetricDataCommand } from "@aws-sdk/client-cloudwatch";

export const getMetricDataHandler = async (rawParams: GetMetricDataParams, ctx: ToolContext<AwsCloudWatchProvider>): Promise<ToolResult> => {
  validateRequiredString(rawParams, "namespace", "Namespace");
  validateRequiredString(rawParams, "metric_name", "Metric name");

  const params = rawParams;
  const period = params.period ?? 300;
  const hours = params.hours ?? 3;
  const stat = params.stat ?? "Average";

  const endTime = new Date();
  const startTime = new Date(endTime.getTime() - hours * 60 * 60 * 1000);

  const dimensions = params.dimensions?.map(d => ({
    Name: d.name,
    Value: d.value,
  }));

  const response = await ctx.provider.metrics.send(new GetMetricDataCommand({
    MetricDataQueries: [{
      Id: "m1",
      MetricStat: {
        Metric: {
          Namespace: params.namespace,
          MetricName: params.metric_name,
          Dimensions: dimensions,
        },
        Period: period,
        Stat: stat,
      },
    }],
    StartTime: startTime,
    EndTime: endTime,
  }));

  const results = response.MetricDataResults?.[0];
  const timestamps = results?.Timestamps ?? [];
  const values = results?.Values ?? [];

  if (timestamps.length === 0) {
    throw noDataError(
      `${params.namespace}/${params.metric_name}`,
      `last ${hours}h`,
    );
  }

  // Build data points sorted by time
  const points = timestamps.map((ts, i) => ({
    timestamp: ts.toISOString().slice(0, 19),
    value: values[i] ?? 0,
  })).sort((a, b) => a.timestamp.localeCompare(b.timestamp));

  // Calculate summary stats
  const vals = points.map(p => p.value);
  const avg = vals.reduce((sum, v) => sum + v, 0) / vals.length;
  const min = Math.min(...vals);
  const max = Math.max(...vals);

  const sections: string[] = [];
  sections.push(`## ${sanitizeForOutput(params.namespace)} / ${sanitizeForOutput(params.metric_name)}`);
  sections.push(`Stat: ${stat} | Period: ${period}s | Range: ${hours}h | Points: ${points.length}`);
  sections.push(`Avg: ${avg.toFixed(2)} | Min: ${min.toFixed(2)} | Max: ${max.toFixed(2)}`);
  sections.push("");

  const headers = ["Timestamp", "Value"];
  const rows = points.map(p => ({
    Timestamp: p.timestamp,
    Value: p.value.toFixed(4),
  }));

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, points.length, rows.length, 0);

  const hints: string[] = [
    "Use tl_metric_anomaly_check to compare against baseline",
    "Use tl_get_metric_statistics for broader statistical analysis",
    "Use tl_describe_alarms to see alarms configured for this metric",
  ];

  return { content: trimmed, hints, pagination };
};
