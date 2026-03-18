import type { DnsMigrationValidationParams } from "./schema.js";

export type { DnsMigrationValidationParams };

export interface DnsRecord {
  id: string;
  zone_id: string;
  zone_name: string;
  type: string;
  name: string;
  content: string;
  ttl: number;
  proxied: boolean;
  created_on: string;
  modified_on: string;
}

export interface MigrationEntry {
  domain: string;
  zone_id: string | null;
  status: string;
  is_active: boolean;
  nameservers_display: string;
  record_count: number;
  record_type_breakdown: Record<string, number>;
  go_no_go: string;
  bind_export: string | null;
  records: DnsRecord[];
}