// Internal types for api gateway inventory handler

export interface ApiGatewayInventoryResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
