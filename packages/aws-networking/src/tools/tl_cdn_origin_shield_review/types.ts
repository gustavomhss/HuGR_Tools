// Internal types for cdn origin shield review handler

export interface CdnOriginShieldReviewResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
