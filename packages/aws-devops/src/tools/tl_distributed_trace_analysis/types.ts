// Internal types for distributed trace analysis handler

export interface DistributedTraceAnalysisResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
