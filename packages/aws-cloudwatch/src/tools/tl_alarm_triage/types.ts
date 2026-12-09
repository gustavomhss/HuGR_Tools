// Internal types for alarm triage

export interface MetricPoint { t: number; v: number }

export interface AlarmTriageEntry {
  alarmName: string;
  alarmArn: string | null;
  state: string;
  metric: string;
  namespace: string;
  statistic: string;
  dimensions: Array<{ Name?: string; Value?: string }>;
  comparison: string;
  periodSec: number;
  threshold: number;
  currentValue: number | null;
  severity: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
  stateChangedAt: string;
  stateChangedMs: number | null;
  historyActions: string[];
  /** Timestamps (ms) of history transitions INTO ALARM. */
  toAlarmTransitions: number[];
  /** Ascending metric datapoints over the lookback window. */
  series: MetricPoint[];
  metricFetchFailed: boolean;
  historyFetchFailed: boolean;
}
