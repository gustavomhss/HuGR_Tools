import type { CanaryHealthSnapshotParams } from "./schema.js";

export type { CanaryHealthSnapshotParams };

// ─── API response shapes ──────────────────────────────────────────

export interface RollingReleaseStage {
  name: string;
  trafficPercent: number;
  deploymentId: string | null;
  status: string;
}

export interface RollingReleaseResponse {
  projectId: string;
  enabled: boolean;
  currentStage: string | null;
  updatedAt: string;
  stages: RollingReleaseStage[] | null;
}

export interface DeploymentListItem {
  uid: string;
  id?: string;
  url: string;
  state: string;
  projectId: string;
  createdAt: number;
  target: string;
  meta: Record<string, unknown>;
}

export interface DeploymentListResponse {
  deployments: DeploymentListItem[];
}

export interface DeploymentDetailResponse {
  id: string;
  url: string;
  state: string;
  readyState: string | null;
  errorMessage: string | null;
  createdAt: number;
  target: string | null;
  meta: Record<string, unknown>;
}

export interface CheckItem {
  id: string;
  name: string;
  status: string;
  conclusion: string;
  deploymentId: string;
  createdAt: number;
}

export interface ChecksResponse {
  checks: CheckItem[];
}

export interface FeatureFlagItem {
  id: string;
  slug: string;
  enabled: boolean;
  projectId: string;
  createdAt: string;
}

export interface FeatureFlagsResponse {
  flags: FeatureFlagItem[];
}

// ─── Extracted / computed types ───────────────────────────────────

export interface ReleaseStateExtracted {
  projectId: string;
  enabled: boolean;
  currentStage: string;
  updatedAt: string;
  stages: RollingReleaseStage[];
}

export interface CanaryDeploymentExtracted {
  id: string;
  url: string;
  state: string;
  readyState: string;
  errorMessage: string | null;
  createdAt: string;
  target: string;
}

export interface CheckSummary {
  total: number;
  passed: number;
  failed: number;
  pending: number;
  failedCheckNames: string[];
}

export interface ActiveFlag {
  id: string;
  slug: string;
  enabled: boolean;
}

export interface ApprovalReadiness {
  mode: "SPIKE_TRIAGE" | "STAGE_APPROVAL" | "MONITORING";
  canGate: boolean;
  currentStage: string;
  nextStageEligible: boolean;
  blockers: string[];
}
