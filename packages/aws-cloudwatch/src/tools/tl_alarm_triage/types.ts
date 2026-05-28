// Internal types for alarm triage

export interface AlarmTriageEntry {
  alarmName: string;
  state: string;
  metric: string;
  namespace: string;
  threshold: number;
  currentValue: number | null;
  breachSeverity: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
  stateChangedAt: string;
  historyActions: string[];
}
