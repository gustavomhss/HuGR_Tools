// Internal types for dns zone audit handler

export interface DnsZoneAuditResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
