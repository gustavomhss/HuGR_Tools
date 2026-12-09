import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsCloudWatchProvider } from "../../adapter/client.js";
import type { AlarmTriageParams } from "./schema.js";
import type { AlarmTriageEntry, MetricPoint } from "./types.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { ToolExecutionError } from "../../formatter/errors.js";
import {
  DescribeAlarmsCommand,
  DescribeAlarmHistoryCommand,
  GetMetricDataCommand,
  type MetricAlarm,
} from "@aws-sdk/client-cloudwatch";
import { injectVerdict, renderVerdict, withSkill, shq } from "@hugr-datadog/shared/incident/protocol";
import { buildAlarmVerdict } from "./verdict.js";
import { buildSkill } from "./skill.js";

type Severity = AlarmTriageEntry["severity"];

function severityOf(currentValue: number | null, threshold: number, comparison: string): Severity {
  if (currentValue === null || threshold === 0) return "MEDIUM";
  // For "less than" alarms, distance below the threshold is the breach.
  const ratio = comparison.startsWith("Less") ? (currentValue === 0 ? Infinity : threshold / currentValue) : currentValue / threshold;
  if (ratio > 2) return "CRITICAL";
  if (ratio > 1.5) return "HIGH";
  if (ratio > 1) return "MEDIUM";
  return "LOW";
}

async function enrichAlarm(ctx: ToolContext<AwsCloudWatchProvider>, alarm: MetricAlarm, startTime: Date, endTime: Date): Promise<AlarmTriageEntry> {
  const [rMetric, rHistory] = await Promise.allSettled([
    ctx.provider.metrics.send(new GetMetricDataCommand({
      MetricDataQueries: [{
        Id: "m1",
        MetricStat: {
          Metric: { Namespace: alarm.Namespace, MetricName: alarm.MetricName, Dimensions: alarm.Dimensions },
          Period: alarm.Period ?? 300,
          Stat: alarm.Statistic ?? alarm.ExtendedStatistic ?? "Average",
        },
      }],
      StartTime: startTime,
      EndTime: endTime,
    })),
    ctx.provider.metrics.send(new DescribeAlarmHistoryCommand({
      AlarmName: alarm.AlarmName,
      HistoryItemType: "StateUpdate",
      StartDate: startTime,
      MaxRecords: 10,
    })),
  ]);

  const result = rMetric.status === "fulfilled" ? rMetric.value.MetricDataResults?.[0] : undefined;
  const values = result?.Values ?? [];
  const stamps = result?.Timestamps ?? [];
  const series: MetricPoint[] = values
    .map((v, i) => ({ t: stamps[i] ? new Date(stamps[i]!).getTime() : NaN, v }))
    .filter((p) => Number.isFinite(p.t) && Number.isFinite(p.v))
    .sort((a, b) => a.t - b.t);
  // GetMetricData returns newest first by default; without timestamps fall back to Values[0].
  const currentValue = series.length > 0 ? series[series.length - 1]!.v : values.length > 0 ? values[0]! : null;

  const historyItems = rHistory.status === "fulfilled" ? (rHistory.value.AlarmHistoryItems ?? []) : [];
  const historyActions = historyItems.map((h) =>
    `${h.Timestamp ? new Date(h.Timestamp).toISOString().slice(0, 19) : ""}: ${sanitizeForOutput(h.HistorySummary ?? "")}`,
  );
  const toAlarmTransitions = historyItems
    .filter((h) => /to ALARM/i.test(h.HistorySummary ?? "") && h.Timestamp)
    .map((h) => new Date(h.Timestamp!).getTime());

  const threshold = alarm.Threshold ?? 0;
  const comparison = alarm.ComparisonOperator ?? "GreaterThanThreshold";
  const changed = alarm.StateUpdatedTimestamp ? new Date(alarm.StateUpdatedTimestamp) : null;
  return {
    alarmName: alarm.AlarmName ?? "unknown",
    alarmArn: alarm.AlarmArn ?? null,
    state: alarm.StateValue ?? "ALARM",
    metric: alarm.MetricName ?? "N/A",
    namespace: alarm.Namespace ?? "N/A",
    statistic: alarm.Statistic ?? alarm.ExtendedStatistic ?? "Average",
    dimensions: alarm.Dimensions ?? [],
    comparison,
    periodSec: alarm.Period ?? 300,
    threshold,
    currentValue,
    severity: severityOf(currentValue, threshold, comparison),
    stateChangedAt: changed ? changed.toISOString().slice(0, 19) : "",
    stateChangedMs: changed ? changed.getTime() : null,
    historyActions,
    toAlarmTransitions,
    series,
    metricFetchFailed: rMetric.status === "rejected",
    historyFetchFailed: rHistory.status === "rejected",
  };
}

export const alarmTriageHandler = async (rawParams: AlarmTriageParams, ctx: ToolContext<AwsCloudWatchProvider>): Promise<ToolResult> => {
  const params = rawParams;
  const hours = params.hours ?? 6;
  const maxItems = params.limit ?? 20;

  // 1. Get alarms in ALARM state
  const [rAlarms, rAllAlarms] = await Promise.allSettled([
    ctx.provider.metrics.send(new DescribeAlarmsCommand({
      StateValue: "ALARM",
      AlarmNamePrefix: params.alarm_name_prefix,
      MaxRecords: maxItems,
    })),
    ctx.provider.metrics.send(new DescribeAlarmsCommand({
      AlarmNamePrefix: params.alarm_name_prefix,
      MaxRecords: 100,
    })),
  ]);

  // ABORT: a failed read of firing alarms must never be reported as "all clear".
  if (rAlarms.status === "rejected") {
    throw new ToolExecutionError(
      "upstream_error",
      "Could not list CloudWatch alarms in ALARM state — alarm status is UNKNOWN (not healthy).",
      "Check cloudwatch:DescribeAlarms permission and region, then retry: aws cloudwatch describe-alarms --state-value ALARM",
    );
  }
  const alarming = rAlarms.value.MetricAlarms ?? [];
  const allAlarms = rAllAlarms.status === "fulfilled" ? (rAllAlarms.value.MetricAlarms ?? []) : [];

  const totalAlarms = Math.max(allAlarms.length, alarming.length);
  const okCount = allAlarms.filter(a => a.StateValue === "OK").length;
  const insufficientCount = allAlarms.filter(a => a.StateValue === "INSUFFICIENT_DATA").length;

  const sections: string[] = [];
  sections.push("## Alarm Triage");
  sections.push(`Total: ${rAllAlarms.status === "fulfilled" ? totalAlarms : "unknown"} | ALARM: ${alarming.length} | OK: ${okCount} | INSUFFICIENT_DATA: ${insufficientCount}`);
  sections.push("");

  if (alarming.length === 0) {
    sections.push("No alarms currently in ALARM state.");
    const decision = `ALL_CLEAR: 0 of ${totalAlarms} CloudWatch alarm(s) in ALARM${params.alarm_name_prefix ? ` (prefix ${params.alarm_name_prefix})` : ""}`
      + `${insufficientCount > 0 ? `; ${insufficientCount} INSUFFICIENT_DATA — those are blind spots, not healthy` : ""}.`;
    sections.unshift(`**${decision}**`, "");
    return withSkill(
      {
        content: sections.join("\n"),
        hints: [decision, "All alarms are healthy", "Use aws_cloudwatch_describe_alarms to review alarm coverage and thresholds"],
      },
      {
        intent: "Confirm no CloudWatch alarm is firing and surface blind spots.",
        how_to_read: "ALL_CLEAR only covers metric alarms matching the prefix; INSUFFICIENT_DATA alarms have no datapoints and cannot fire.",
        next_actions: insufficientCount > 0 ? [{
          action: "List INSUFFICIENT_DATA alarms (metrics not reporting)",
          when: `${insufficientCount} alarm(s) in INSUFFICIENT_DATA`,
          expected_outcome: "Alarms whose metric stopped reporting — a dead agent or deleted resource can hide an outage.",
          command: `aws cloudwatch describe-alarms --state-value INSUFFICIENT_DATA${params.alarm_name_prefix ? ` --alarm-name-prefix ${shq(params.alarm_name_prefix)}` : ""} --query 'MetricAlarms[].{N:AlarmName,M:MetricName,At:StateUpdatedTimestamp}' --output table`,
        }] : [],
        caveats: ["Composite alarms are not included."],
      },
    );
  }

  // 2. For each alarm in ALARM state, get recent metric data + history
  const endTime = new Date(ctx.clock?.now() ?? Date.now());
  const startTime = new Date(endTime.getTime() - hours * 60 * 60 * 1000);

  const enriched = await Promise.allSettled(alarming.slice(0, 10).map((alarm) => enrichAlarm(ctx, alarm, startTime, endTime)));
  const entries = enriched
    .filter((r): r is PromiseFulfilledResult<AlarmTriageEntry> => r.status === "fulfilled")
    .map((r) => r.value);

  const severityOrder: Record<string, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
  entries.sort((a, b) => (severityOrder[a.severity] ?? 4) - (severityOrder[b.severity] ?? 4));

  // Table
  sections.push("## Alarming");
  const headers = ["Severity", "Alarm", "Metric", "Namespace", "Current", "Threshold", "Since"];
  const rows = entries.map(e => ({
    Severity: e.severity,
    Alarm: sanitizeForOutput(e.alarmName).slice(0, 40),
    Metric: sanitizeForOutput(e.metric),
    Namespace: sanitizeForOutput(e.namespace),
    Current: e.currentValue != null ? e.currentValue.toFixed(2) : "N/A",
    Threshold: `${e.threshold}`,
    Since: e.stateChangedAt,
  }));

  sections.push(formatCSV(headers, rows));
  sections.push("");

  // History
  for (const entry of entries.slice(0, 5)) {
    if (entry.historyActions.length > 0) {
      sections.push(`### ${sanitizeForOutput(entry.alarmName)} History`);
      for (const action of entry.historyActions.slice(0, 3)) {
        sections.push(`  ${action}`);
      }
      sections.push("");
    }
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, entries.length, rows.length, 0);

  const critical = entries.filter(e => e.severity === "CRITICAL").length;
  const hints: string[] = [
    "Use aws_cloudwatch_get_metric_data for deeper metric investigation on specific alarms",
    "Use aws_cloudwatch_log_error_investigation to correlate with log errors",
    ...(critical > 0 ? [`CRITICAL: ${critical} alarm(s) significantly exceed threshold`] : []),
  ];

  // 3. Incident protocol — onset, cascade, cross-system join, memory, impact, skill
  const v = await buildAlarmVerdict(ctx, {
    entries, since: startTime.getTime(), until: endTime.getTime(), totalAlarms, insufficient: insufficientCount, config: params.correlate,
  });
  return withSkill(
    { content: injectVerdict(trimmed, renderVerdict(v.verdict)), hints: [v.verdict.decision, ...hints], pagination },
    buildSkill(v),
  );
};
