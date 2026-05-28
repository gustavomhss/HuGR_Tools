// Internal types for capacity utilization audit handler

export interface CapacityAuditItem {
  tableName: string;
  billingMode: string;
  readCapacity: number;
  writeCapacity: number;
  gsiCount: number;
}
