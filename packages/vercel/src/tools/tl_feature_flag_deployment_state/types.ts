import type { FeatureFlagDeploymentStateParams } from "./schema.js";

export type { FeatureFlagDeploymentStateParams };

// ─── API response shapes ──────────────────────────────────────────

export interface ProjectResponse {
  id: string;
  name: string;
  framework: string | null;
  live: boolean | null;
  teamId: string | null;
}

export interface ProjectFlag {
  id: string;
  slug: string;
  enabled: boolean;
  createdAt: string;
  description?: string;
  rules?: unknown[];
}

export interface ProjectFlagsResponse {
  flags: ProjectFlag[];
}

export interface DeploymentResponse {
  id: string;
  url: string;
  state: string;
  target: string | null;
  projectId: string;
  createdAt: number;
  meta: Record<string, unknown>;
}

export interface DeploymentFlag {
  id: string;
  slug: string;
  enabled: boolean;
}

export interface DeploymentFlagsResponse {
  flags?: DeploymentFlag[];
}

export interface FlagDetail {
  id: string;
  slug: string;
  enabled: boolean;
  description: string;
  createdAt: string;
  rules: unknown[];
}

// ─── Transformation intermediates ─────────────────────────────────

export interface ProjectMeta {
  id: string;
  name: string;
  framework: string;
  live: boolean;
}

export interface DeploymentMeta {
  id: string;
  url: string;
  state: string;
  target: string;
  createdAt: number;
}

export interface FlagMatrixEntry {
  slug: string;
  project_enabled: boolean | null;
  deployment_enabled: boolean | null;
  sync_status: "SYNCED" | "DRIFTED" | "DEPLOYMENT_MISSING" | "PROJECT_MISSING";
}

export interface DriftSummary {
  driftedFlags: FlagMatrixEntry[];
  overall_status: "CLEAN" | "DRIFT_DETECTED";
  flagCount: number;
}
