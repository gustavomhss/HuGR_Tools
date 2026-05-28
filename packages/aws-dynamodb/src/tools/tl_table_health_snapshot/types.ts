// Internal types for table health snapshot handler

export interface TableHealthSummary {
  name: string;
  status: string;
  itemCount: number;
  sizeBytes: number;
  billingMode: string;
  tableClass: string;
  gsiCount: number;
  lsiCount: number;
  streamEnabled: boolean;
  ttlEnabled: boolean;
  backupStatus: string;
}
