// Internal types for cdn distribution review handler

export interface CdnDistributionReviewResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
