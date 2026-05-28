import type { AsyncRunTrackerParams } from "./schema.js";

export type { AsyncRunTrackerParams };

export interface ActionRunSummary {
  id: string;
  run_id: string;
  status: string;
  type: string;
  created_at: string;
  updated_at: string;
}

export interface ActionRunDetail {
  id: string;
  run_id: string;
  status: string;
  type: string;
  created_at: string;
  updated_at: string;
  metadata: Record<string, unknown>;
}

export interface LogEntry {
  timestamp: string;
  level: string;
  message: string;
}

export interface ProjectDetail {
  ref: string;
  name: string;
  status: string;
  region: string;
  organization_id: string;
  created_at: string;
  db_version: string;
}

export interface HealthService {
  name: string;
  status: string;
  error: string | null;
}

export interface BranchDetail {
  id: string;
  name: string;
  status: string;
  project_ref: string;
  created_at: string;
  is_default: boolean;
}
