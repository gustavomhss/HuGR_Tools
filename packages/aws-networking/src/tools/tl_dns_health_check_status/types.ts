// Internal types for dns health check status handler

export interface DnsHealthCheckStatusResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
