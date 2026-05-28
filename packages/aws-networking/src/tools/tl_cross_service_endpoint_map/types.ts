// Internal types for cross service endpoint map handler

export interface CrossServiceEndpointMapResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
