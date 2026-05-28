// Internal types for sfn execution timeline handler

export interface SfnExecutionTimelineResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
