// Internal types for pipeline stage analysis handler

export interface PipelineStageAnalysisResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
