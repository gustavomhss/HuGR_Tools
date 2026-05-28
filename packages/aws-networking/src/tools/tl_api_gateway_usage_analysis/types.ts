// Internal types for api gateway usage analysis handler

export interface ApiGatewayUsageAnalysisResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
