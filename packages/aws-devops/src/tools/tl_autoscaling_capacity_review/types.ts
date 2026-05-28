// Internal types for autoscaling capacity review handler

export interface AutoscalingCapacityReviewResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
