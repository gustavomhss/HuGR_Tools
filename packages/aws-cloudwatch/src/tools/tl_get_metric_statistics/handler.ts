import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsCloudWatchProvider } from "../../adapter/client.js";
import type { GetMetricStatisticsParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError, validateRequiredString } from "../../formatter/errors.js";
import { GetMetricStatisticsCommand } from "@aws-sdk/client-cloudwatch";

export const getMetricStatisticsHandler = async (rawParams: GetMetricStatisticsParams, ctx: ToolContext<AwsCloudWatchProvider>): Promise<ToolResult> => {
  validateRequiredString(rawParams, "namespace", "Namespace");
  validateRequiredString(rawParams, "metric_name", "Metric name");

  const params = rawParams;
  const period = params.period ?? 300;
  const hours = params.hours ?? 6;
  const statistics = params.statistics ?? ["Average", "Minimum", "Maximum"];

  const endTime = new Date();
  const startTime = new Date(endTime.getTime() - hours * 60 * 60 * 1000);

  const dimensions = params.dimensions?.map(d => ({
    Name: d.name,
    Value: d.value,
  }));

  const response = await ctx.provider.metrics.send(new GetMetricStatisticsCommand({
    Namespace: params.namespace,
    MetricName: params.metric_name,
    Dimensions: dimensions,
    StartTime: startTime,
    EndTime: endTime,
    Period: period,
    Statistics: statistics,
  }));

  const datapoints = response.Datapoints ?? [];

  if (datapoints.length === 0) {
    throw noDataError(`${params.namespace}/${params.metric_name}`, `last ${hours}h`);
  }

  // Sort by timestamp
  datapoints.sort((a, b) =>
    (a.Timestamp?.getTime() ?? 0) - (b.Timestamp?.getTime() ?? 0),
  );

  const sections: string[] = [];
  sections.push(`## ${sanitizeForOutput(params.namespace)} / ${sanitizeForOutput(params.metric_name)}`);
  sections.push(`Period: ${period}s | Range: ${hours}h | Datapoints: ${datapoints.length}`);
  sections.push("");

  // Overall stats
  const avgs = datapoints.filter(d => d.Average !== undefined).map(d => d.Average!);
  if (avgs.length > 0) {
    const overallAvg = avgs.reduce((s, v) => s + v, 0) / avgs.length;
    const overallMin = Math.min(...avgs);
    const overallMax = Math.max(...avgs);
    sections.push(`Overall — Avg: ${overallAvg.toFixed(2)} | Min: ${overallMin.toFixed(2)} | Max: ${overallMax.toFixed(2)}`);
    sections.push("");
  }

  const headers: string[] = ["Timestamp"];
  if (statistics.includes("Average")) headers.push("Average");
  if (statistics.includes("Minimum")) headers.push("Minimum");
  if (statistics.includes("Maximum")) headers.push("Maximum");
  if (statistics.includes("Sum")) headers.push("Sum");
  if (statistics.includes("SampleCount")) headers.push("SampleCount");

  const rows = datapoints.map(dp => {
    const row: Record<string, string> = {
      Timestamp: dp.Timestamp?.toISOString().slice(0, 19) ?? "",
    };
    if (statistics.includes("Average")) row["Average"] = dp.Average?.toFixed(4) ?? "";
    if (statistics.includes("Minimum")) row["Minimum"] = dp.Minimum?.toFixed(4) ?? "";
    if (statistics.includes("Maximum")) row["Maximum"] = dp.Maximum?.toFixed(4) ?? "";
    if (statistics.includes("Sum")) row["Sum"] = dp.Sum?.toFixed(4) ?? "";
    if (statistics.includes("SampleCount")) row["SampleCount"] = dp.SampleCount?.toFixed(0) ?? "";
    return row;
  });

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, datapoints.length, rows.length, 0);

  const hints: string[] = [
    "Use tl_metric_anomaly_check to compare with baseline automatically",
    "Use tl_get_metric_data for GetMetricData API (supports math expressions)",
  ];

  return { content: trimmed, hints, pagination };
};
