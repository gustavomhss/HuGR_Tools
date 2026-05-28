// Internal types for backup job status handler

export interface BackupJobRow {
  jobId: string;
  state: string;
  resourceType: string;
  vaultName: string;
  creationDate: string;
  completionDate: string;
  sizeBytes: number;
}
