import type { FleetDbAuditParams } from "./schema.js";

export type { FleetDbAuditParams };

export interface ProjectItem {
  ref: string;
  name: string;
  status: string;
  region: string;
  organization_id: string;
  created_at: string;
  db_version: string;
}

export interface DatabaseBackup {
  id: string;
  status: string;
  created_at: string;
  size_bytes: number;
  project_ref: string;
}

export interface DiskConfig {
  size_gb: number;
  disk_iops: number;
  disk_throughput: number;
  disk_type: string;
  project_ref: string;
}

export interface DiskUtil {
  available_percent: number;
  used_percent: number;
  total_size_bytes: number;
}

export interface AuditedProject extends ProjectItem {
  backups: DatabaseBackup[];
  diskConfig: DiskConfig | null;
  diskUtil: DiskUtil | null;
  backupCount: number;
  latestBackupAt: string | null;
  daysSinceLastBackup: number | null;
  hasBackupRisk: boolean;
  diskUsedPercent: number | null;
  hasDiskRisk: boolean;
  riskScore: number;
}
