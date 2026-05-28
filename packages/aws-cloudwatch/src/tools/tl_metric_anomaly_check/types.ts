// Internal types for metric anomaly check

export interface AnomalyResult {
  metric: string;
  namespace: string;
  baselineAvg: number;
  baselineStdDev: number;
  recentAvg: number;
  deviationRatio: number;
  isAnomaly: boolean;
  direction: "above" | "below" | "normal";
}
