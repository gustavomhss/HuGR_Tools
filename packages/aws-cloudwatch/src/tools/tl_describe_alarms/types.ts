// Internal types for describe alarms

export interface AlarmRow {
  name: string;
  state: string;
  metric: string;
  namespace: string;
  threshold: string;
  period: number;
  evaluationPeriods: number;
  lastUpdated: string;
}
