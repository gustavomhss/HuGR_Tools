// Internal types for build failure triage handler

export interface BuildFailureTriageResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
