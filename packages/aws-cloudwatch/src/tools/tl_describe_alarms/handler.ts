import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsCloudWatchProvider } from "../../adapter/client.js";
import type { DescribeAlarmsParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { DescribeAlarmsCommand } from "@aws-sdk/client-cloudwatch";

export const describeAlarmsHandler = async (rawParams: DescribeAlarmsParams, ctx: ToolContext<AwsCloudWatchProvider>): Promise<ToolResult> => {
  const params = rawParams;
  const maxItems = params.limit ?? 50;

  const command = new DescribeAlarmsCommand({
    StateValue: params.state_value as "OK" | "ALARM" | "INSUFFICIENT_DATA" | undefined,
    AlarmNamePrefix: params.alarm_name_prefix,
    MaxRecords: maxItems,
  });

  const response = await ctx.provider.metrics.send(command);
  const alarms = response.MetricAlarms ?? [];

  if (alarms.length === 0) {
    throw noDataError("alarms", params.state_value ? `state=${params.state_value}` : "this account/region");
  }

  // State distribution
  const stateCounts: Record<string, number> = {};
  for (const a of alarms) {
    const state = a.StateValue ?? "UNKNOWN";
    stateCounts[state] = (stateCounts[state] ?? 0) + 1;
  }

  const sections: string[] = [];
  sections.push(`## CloudWatch Alarms (${alarms.length})`);
  sections.push("");

  sections.push("State Distribution:");
  for (const [state, count] of Object.entries(stateCounts)) {
    sections.push(`  ${state}: ${count}`);
  }
  sections.push("");

  const headers = ["Name", "State", "Metric", "Namespace", "Threshold", "Period", "EvalPeriods", "LastUpdated"];
  const rows = alarms.map(a => ({
    Name: sanitizeForOutput(a.AlarmName ?? ""),
    State: a.StateValue ?? "UNKNOWN",
    Metric: sanitizeForOutput(a.MetricName ?? "N/A"),
    Namespace: sanitizeForOutput(a.Namespace ?? "N/A"),
    Threshold: `${a.ComparisonOperator ?? ""} ${a.Threshold ?? ""}`,
    Period: `${a.Period ?? 0}s`,
    EvalPeriods: `${a.EvaluationPeriods ?? 0}`,
    LastUpdated: sanitizeForOutput(a.StateUpdatedTimestamp?.toISOString() ?? "").slice(0, 19),
  }));

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, alarms.length, rows.length, 0);

  const hints: string[] = [
    "Use tl_alarm_triage for deep investigation of alarms in ALARM state",
    "Use tl_alarm_coverage_gap to find services missing alarm coverage",
    "Use tl_get_metric_data to inspect the metric behind a specific alarm",
  ];

  return { content: trimmed, hints, pagination };
};
