// Internal types for filesystem backup compliance
export interface BackupComplianceSummary {
  fileSystemId: string;
  backupPolicyStatus: string;
  compliant: boolean;
}
