// Internal types for DB instance health
export interface InstanceHealthSummary {
  identifier: string;
  engine: string;
  version: string;
  instanceClass: string;
  status: string;
  multiAZ: boolean;
  storageGiB: number;
  storageType: string;
  encrypted: boolean;
  autoMinorUpgrade: boolean;
  backupRetention: number;
  pendingMaintenance: number;
  recentEvents: number;
}
