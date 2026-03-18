import type { ZarazMigrationReadinessParams } from "./schema.js";

export type { ZarazMigrationReadinessParams };

export interface ZoneInfo {
  id: string;
  name: string;
}

export interface ZoneHistoryEntry {
  id: string;
  description: string;
  createdAt: string;
  createdBy: string;
}

export interface PerZoneAssessment {
  zone_id: string;
  zone_name: string;
  tools_count: number;
  triggers_count: number;
  consent_enabled: boolean;
  auto_inject: boolean;
  workflow: string;
  readiness_status: string;
  blockers: string[];
  history_entries: ZoneHistoryEntry[];
}

export interface MigrationSummary {
  total_zones: number;
  ready_count: number;
  blocked_count: number;
  error_count: number;
  overall_status: string;
  migration_context: string;
}
