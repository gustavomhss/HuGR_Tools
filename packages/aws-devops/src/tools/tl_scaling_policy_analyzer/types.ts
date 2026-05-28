// Internal types for scaling policy analyzer handler

export interface ScalingPolicyAnalyzerResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
