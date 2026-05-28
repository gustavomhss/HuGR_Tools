// Internal types for backup compliance
export interface BackupComplianceItem {
  identifier: string;
  engine: string;
  retentionDays: number;
  compliant: boolean;
  hasAutomatedBackup: boolean;
  encrypted: boolean;
  latestSnapshotAge: number | null;
}
