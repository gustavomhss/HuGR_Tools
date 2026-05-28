// Internal types for workflow execution triage handler

export interface WorkflowExecutionTriageResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
