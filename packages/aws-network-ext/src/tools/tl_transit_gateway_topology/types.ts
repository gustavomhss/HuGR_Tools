// Internal types for transit gateway topology handler

export interface TransitGatewayTopologyResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
