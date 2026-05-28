// Internal types for target group drain handler

export interface TargetGroupDrainResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
