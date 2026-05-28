// Internal types for backup compliance check handler

export interface BackupComplianceItem {
  tableName: string;
  pitrEnabled: boolean;
  backupCount: number;
  lastBackup: string;
  compliant: boolean;
}
