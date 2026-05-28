// Internal types for api gateway stage drift handler

export interface ApiGatewayStageDriftResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
