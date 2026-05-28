// Internal types for pipeline health dashboard handler

export interface PipelineHealthDashboardResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
