// Internal types for get metric statistics

export interface StatisticsRow {
  timestamp: string;
  average?: number;
  minimum?: number;
  maximum?: number;
  sum?: number;
  sampleCount?: number;
}
