import type { PitrRestoreReadinessParams } from "./schema.js";

export type { PitrRestoreReadinessParams };

// ─── API response types ───────────────────────────────────────────

export interface ProjectResponse {
  ref: string;
  name: string;
  status: string;
  region: string;
  db_version: string;
  organization_id: string;
  created_at: string;
}

export interface BackupEntry {
  id: string;
  status: string;
  created_at: string;
  size_bytes: number;
  project_ref: string;
}

export interface BackupsResponse {
  backups: BackupEntry[];
  pitr_enabled?: boolean;
}

export interface ConnectionRow {
  state: string;
  connection_count: number;
}

export interface DatabaseQueryResponse {
  rows: ConnectionRow[];
}

// ─── Derived computation types ────────────────────────────────────

export interface ProjectSummary {
  ref: string;
  name: string;
  status_raw: string;
  status_label: string;
  region: string;
  db_version: string;
  created_at: string;
}

export interface BackupSummary {
  pitr_enabled: boolean;
  successful_backups: BackupEntry[];
  latest_backup: BackupEntry | null;
  oldest_backup: BackupEntry | null;
  backup_count: number;
}

export interface ConnectionSummary {
  active_connections: number;
  idle_connections: number;
  total_connections: number;
  data_available: boolean;
  rows: ConnectionRow[];
}

export interface ReadinessVerdict {
  verdict: "READY" | "NOT_READY";
  blockers: string[];
}

export interface BackupTableRow {
  id: string;
  status: string;
  created_at: string;
  size_mb: string;
}
