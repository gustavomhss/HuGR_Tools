// Internal types for VPC endpoint audit handler

export interface VpcEndpointAuditResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
