// Internal types for dns failover readiness handler

export interface DnsFailoverReadinessResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
