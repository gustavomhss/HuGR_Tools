import type { BuildCacheHealthParams } from "./schema.js";

export type { BuildCacheHealthParams };

export interface ArtifactStatus {
  status: string;
  enabled: boolean;
  size: number;
}

export interface DeploymentListItem {
  uid: string;
  id?: string;
  url: string;
  state: string;
  createdAt: number;
  meta?: {
    buildDuration?: number;
    gitCommitMessage?: string;
    gitCommitSha?: string;
    gitBranch?: string;
  };
  target?: string;
}

export interface DeploymentListResponse {
  deployments: DeploymentListItem[];
  pagination?: { count: number; next: number | null };
}

export interface DeploymentDetail {
  id: string;
  url: string;
  state: string;
  createdAt: number;
  buildDuration?: number | null;
  meta?: {
    gitCommitSha?: string;
    gitCommitMessage?: string;
    gitBranch?: string;
  };
  projectId?: string;
  target?: string;
}

export interface EnrichedDeployment {
  id: string;
  url: string;
  state: string;
  createdAt: number;
  buildDuration: number | null;
  gitCommitMessage: string;
  gitCommitSha: string;
  gitBranch: string;
  target: string;
}

export interface RegressionAnalysis {
  baselineDurationMs: number | null;
  currentDurationMs: number | null;
  regressionFactor: number | null;
  regressionDetected: boolean;
  regressionOnsetDeployment: EnrichedDeployment | null;
  insufficientData: boolean;
}
