import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsCloudWatchProvider } from "../../adapter/client.js";
import type { AlarmTriageParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import {
  DescribeAlarmsCommand,
  DescribeAlarmHistoryCommand,
  GetMetricDataCommand,
} from "@aws-sdk/client-cloudwatch";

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

  const alarming = rAlarms.status === "fulfilled" ? (rAlarms.value.MetricAlarms ?? []) : [];
  const allAlarms = rAllAlarms.status === "fulfilled" ? (rAllAlarms.value.MetricAlarms ?? []) : [];

  const totalAlarms = allAlarms.length;
  const okCount = allAlarms.filter(a => a.StateValue === "OK").length;
  const insufficientCount = allAlarms.filter(a => a.StateValue === "INSUFFICIENT_DATA").length;

  const sections: string[] = [];
  sections.push("## Alarm Triage");
  sections.push(`Total: ${totalAlarms} | ALARM: ${alarming.length} | OK: ${okCount} | INSUFFICIENT_DATA: ${insufficientCount}`);
  sections.push("");

  if (alarming.length === 0) {
    sections.push("No alarms currently in ALARM state.");
    const content = sections.join("\n");
    return {
      content,
      hints: [
        "All alarms are healthy",
        "Use tl_alarm_coverage_gap to check for missing alarm coverage",
      ],
    };
  }

  // 2. For each alarm in ALARM state, get recent metric data + history
  const endTime = new Date();
  const startTime = new Date(endTime.getTime() - hours * 60 * 60 * 1000);

  const enriched = await Promise.allSettled(
    alarming.slice(0, 10).map(async alarm => {
      const [rMetric, rHistory] = await Promise.allSettled([
        ctx.provider.metrics.send(new GetMetricDataCommand({
          MetricDataQueries: [{
            Id: "m1",
            MetricStat: {
              Metric: {
                Namespace: alarm.Namespace,
                MetricName: alarm.MetricName,
                Dimensions: alarm.Dimensions,
              },
              Period: alarm.Period ?? 300,
              Stat: alarm.Statistic ?? "Average",
            },
          }],
          StartTime: startTime,
          EndTime: endTime,
        })),
        ctx.provider.metrics.send(new DescribeAlarmHistoryCommand({
          AlarmName: alarm.AlarmName,
          HistoryItemType: "StateUpdate",
          MaxRecords: 5,
        })),
      ]);

      const metricValues = rMetric.status === "fulfilled"
        ? (rMetric.value.MetricDataResults?.[0]?.Values ?? [])
        : [];
      const currentValue = metricValues.length > 0 ? metricValues[0] : null;

      const historyItems = rHistory.status === "fulfilled"
        ? (rHistory.value.AlarmHistoryItems ?? [])
        : [];
      const historyActions = historyItems.map(h =>
        `${h.Timestamp?.toISOString().slice(0, 19) ?? ""}: ${sanitizeForOutput(h.HistorySummary ?? "")}`
      );

      // Severity: how far past threshold
      const threshold = alarm.Threshold ?? 0;
      let severity: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW" = "MEDIUM";
      if (currentValue !== null && currentValue !== undefined && threshold > 0) {
        const ratio = currentValue / threshold;
        if (ratio > 2) severity = "CRITICAL";
        else if (ratio > 1.5) severity = "HIGH";
        else if (ratio > 1) severity = "MEDIUM";
        else severity = "LOW";
      }

      return {
        alarmName: alarm.AlarmName ?? "unknown",
        state: alarm.StateValue ?? "ALARM",
        metric: alarm.MetricName ?? "N/A",
        namespace: alarm.Namespace ?? "N/A",
        threshold,
        currentValue,
        severity,
        stateChangedAt: alarm.StateUpdatedTimestamp?.toISOString().slice(0, 19) ?? "",
        historyActions,
      };
    }),
  );

  // Sort by severity
  const entries = enriched
    .filter(r => r.status === "fulfilled")
    .map(r => (r as PromiseFulfilledResult<typeof enriched[0] extends PromiseSettledResult<infer T> ? T : never>).value);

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
    "Use tl_get_metric_data for deeper metric investigation on specific alarms",
    "Use tl_log_error_investigation to correlate with log errors",
    ...(critical > 0 ? [`CRITICAL: ${critical} alarm(s) significantly exceed threshold`] : []),
  ];

  return { content: trimmed, hints, pagination };
};
