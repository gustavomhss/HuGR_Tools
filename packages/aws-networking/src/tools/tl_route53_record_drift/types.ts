// Internal types for route53 record drift handler

export interface Route53RecordDriftResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
