// Internal types for pipeline execution history handler

export interface PipelineExecutionHistoryResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
