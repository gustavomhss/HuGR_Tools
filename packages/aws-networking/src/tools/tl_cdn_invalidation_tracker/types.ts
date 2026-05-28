// Internal types for cdn invalidation tracker handler

export interface CdnInvalidationTrackerResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
