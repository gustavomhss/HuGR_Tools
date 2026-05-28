// Internal types for snapshot inventory
export interface SnapshotRow {
  identifier: string;
  dbInstance: string;
  engine: string;
  status: string;
  snapshotType: string;
  encrypted: boolean;
  storageGiB: number;
  createdAt: string;
}
