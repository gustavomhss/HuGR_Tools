// Internal types for Athena query performance

export interface QueryRow {
  queryId: string;
  state: string;
  database: string;
  scannedMB: string;
  runtimeMs: string;
  querySummary: string;
}
