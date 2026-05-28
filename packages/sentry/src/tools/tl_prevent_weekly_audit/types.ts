import type { PreventWeeklyAuditParams } from "./schema.js";

export type { PreventWeeklyAuditParams };

// ─── API response shapes ─────────────────────────────────────────

export interface PreventOwner {
  name: string;
  type: string;
}

export interface PreventOwnersResponse {
  owners: PreventOwner[];
}

export interface PreventRepository {
  id: string;
  name: string;
  owner: string;
  status: string;
  lastSyncAt: string;
}

export interface PreventRepositoriesResponse {
  repositories: PreventRepository[];
}

export interface PreventSyncStatus {
  owner: string;
  syncedAt: string | null;
  status: string;
  isPending: boolean;
}

export interface PreventFinding {
  id: string;
  title: string;
  severity: string;
  status: string;
  repository: string;
  owner: string;
  createdAt: string;
}

export interface PreventFindingsResponse {
  findings: PreventFinding[];
}

// ─── Transformation output shapes ───────────────────────────────

export interface RepositoryWithSync extends PreventRepository {
  syncedAt: string | null;
  syncStaleDays: number | null;
  syncFailed: boolean;
}

export interface SeverityBuckets {
  critical: number;
  high: number;
  medium: number;
  low: number;
  unknown: number;
  total: number;
  pct_critical: number;
  pct_high: number;
  pct_medium: number;
  pct_low: number;
  pct_unknown: number;
}

export interface SlaBreachedFinding extends PreventFinding {
  age_days: number;
}

export interface FindingsByRepo {
  repository: string;
  owner: string;
  critical: number;
  high: number;
  medium: number;
  low: number;
  total: number;
}

export interface AuditSummary {
  total_repos: number;
  owner_count: number;
  repos_with_sync_failure: number;
  total_findings: number;
  sla_breached_count: number;
  severity_buckets: SeverityBuckets;
  sla_breached_findings: SlaBreachedFinding[];
  findings_by_repo: FindingsByRepo[];
  sync_failed_repos: RepositoryWithSync[];
  all_repos: RepositoryWithSync[];
  audit_date: string;
}
