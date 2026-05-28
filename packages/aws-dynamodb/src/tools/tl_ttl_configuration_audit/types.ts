// Internal types for TTL configuration audit handler

export interface TtlAuditItem {
  tableName: string;
  ttlStatus: string;
  ttlAttribute: string;
  itemCount: number;
}
