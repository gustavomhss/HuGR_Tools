// Internal types for backup plan compliance handler

export interface BackupPlanRow {
  name: string;
  planId: string;
  versionId: string;
  creationDate: string;
  ruleCount: number;
}
