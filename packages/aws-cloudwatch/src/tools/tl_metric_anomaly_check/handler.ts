import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsCloudWatchProvider } from "../../adapter/client.js";
import type { MetricAnomalyCheckParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError, validateRequiredString } from "../../formatter/errors.js";
import { GetMetricDataCommand } from "@aws-sdk/client-cloudwatch";

export const metricAnomalyCheckHandler = async (rawParams: MetricAnomalyCheckParams, ctx: ToolContext<AwsCloudWatchProvider>): Promise<ToolResult> => {
  validateRequiredString(rawParams, "namespace", "Namespace");
  validateRequiredString(rawParams, "metric_name", "Metric name");

  const params = rawParams;
  const baselineHours = params.baseline_hours ?? 24;
  const recentHours = params.recent_hours ?? 1;
  const threshold = params.deviation_threshold ?? 2.0;

  const endTime = new Date();
  const baselineStart = new Date(endTime.getTime() - baselineHours * 60 * 60 * 1000);
  const recentStart = new Date(endTime.getTime() - recentHours * 60 * 60 * 1000);

  const dimensions = params.dimensions?.map(d => ({
    Name: d.name,
    Value: d.value,
  }));

  const period = recentHours <= 1 ? 60 : 300;

  // Get baseline and recent data in parallel
  const [rBaseline, rRecent] = await Promise.allSettled([
    ctx.provider.metrics.send(new GetMetricDataCommand({
      MetricDataQueries: [{
        Id: "baseline",
        MetricStat: {
          Metric: {
            Namespace: params.namespace,
            MetricName: params.metric_name,
            Dimensions: dimensions,
          },
          Period: 300,
          Stat: "Average",
        },
      }],
      StartTime: baselineStart,
      EndTime: recentStart,
    })),
    ctx.provider.metrics.send(new GetMetricDataCommand({
      MetricDataQueries: [{
        Id: "recent",
        MetricStat: {
          Metric: {
            Namespace: params.namespace,
            MetricName: params.metric_name,
            Dimensions: dimensions,
          },
          Period: period,
          Stat: "Average",
        },
      }],
      StartTime: recentStart,
      EndTime: endTime,
    })),
  ]);

  if (rBaseline.status === "rejected") throw rBaseline.reason as Error;
  if (rRecent.status === "rejected") throw rRecent.reason as Error;

  const baselineValues = rBaseline.value.MetricDataResults?.[0]?.Values ?? [];
  const recentValues = rRecent.value.MetricDataResults?.[0]?.Values ?? [];

  if (baselineValues.length === 0 && recentValues.length === 0) {
    throw noDataError(`${params.namespace}/${params.metric_name}`, `last ${baselineHours}h`);
  }

  // Calculate baseline stats
  const baselineAvg = baselineValues.length > 0
    ? baselineValues.reduce((s, v) => s + v, 0) / baselineValues.length
    : 0;
  const baselineStdDev = baselineValues.length > 1
    ? Math.sqrt(baselineValues.reduce((s, v) => s + (v - baselineAvg) ** 2, 0) / (baselineValues.length - 1))
    : 0;

  // Calculate recent stats
  const recentAvg = recentValues.length > 0
    ? recentValues.reduce((s, v) => s + v, 0) / recentValues.length
    : 0;
  const recentMin = recentValues.length > 0 ? Math.min(...recentValues) : 0;
  const recentMax = recentValues.length > 0 ? Math.max(...recentValues) : 0;

  // Anomaly detection
  const deviation = baselineStdDev > 0 ? (recentAvg - baselineAvg) / baselineStdDev : 0;
  const isAnomaly = Math.abs(deviation) > threshold;
  const direction = deviation > threshold ? "above" : deviation < -threshold ? "below" : "normal";

  const sections: string[] = [];
  sections.push(`## Anomaly Check — ${sanitizeForOutput(params.namespace)} / ${sanitizeForOutput(params.metric_name)}`);
  sections.push("");
  sections.push(`Status: ${isAnomaly ? "ANOMALY DETECTED" : "NORMAL"}`);
  sections.push(`Direction: ${direction}`);
  sections.push(`Deviation: ${deviation.toFixed(2)} standard deviations (threshold: ${threshold})`);
  sections.push("");

  sections.push("## Baseline (last " + baselineHours + "h excluding recent " + recentHours + "h)");
  sections.push(`  Average: ${baselineAvg.toFixed(4)}`);
  sections.push(`  Std Dev: ${baselineStdDev.toFixed(4)}`);
  sections.push(`  Data points: ${baselineValues.length}`);
  sections.push("");

  sections.push(`## Recent (last ${recentHours}h)`);
  sections.push(`  Average: ${recentAvg.toFixed(4)}`);
  sections.push(`  Min: ${recentMin.toFixed(4)} | Max: ${recentMax.toFixed(4)}`);
  sections.push(`  Data points: ${recentValues.length}`);

  if (isAnomaly) {
    sections.push("");
    sections.push(`## Assessment`);
    const pctChange = baselineAvg !== 0 ? ((recentAvg - baselineAvg) / baselineAvg * 100) : 0;
    sections.push(`Recent avg is ${Math.abs(pctChange).toFixed(1)}% ${pctChange > 0 ? "higher" : "lower"} than baseline`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

  const hints: string[] = [
    ...(isAnomaly ? [`ANOMALY: ${params.metric_name} is ${deviation.toFixed(1)} std devs ${direction} normal`] : []),
    "Use tl_get_metric_data for raw time-series data",
    "Use tl_alarm_triage to check alarm status for this metric",
    "Use tl_log_error_investigation to correlate with log errors",
  ];

  return { content: trimmed, hints, pagination };
};
