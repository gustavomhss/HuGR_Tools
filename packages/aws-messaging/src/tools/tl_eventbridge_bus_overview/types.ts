// Internal types for eventbridge bus overview handler

export interface EventbridgeBusOverviewResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
