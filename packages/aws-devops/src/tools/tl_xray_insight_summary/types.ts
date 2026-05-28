// Internal types for xray insight summary handler

export interface XrayInsightSummaryResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
