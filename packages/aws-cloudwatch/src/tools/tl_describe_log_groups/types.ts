// Internal types for describe log groups

export interface LogGroupRow {
  name: string;
  storedBytes: number;
  retentionDays: number | null;
  createdAt: string;
}
