import type { CanaryRollbackContextParams } from "./schema.js";

export type { CanaryRollbackContextParams };

export interface RollingReleaseStage {
  id: string;
  traffic: number;
  deploymentId: string;
  status: string;
}

export interface RollingReleaseResponse {
  projectId: string;
  enabled: boolean;
  currentStage: string;
  stages: RollingReleaseStage[];
  updatedAt: string;
}

export interface AliasItem {
  id: string;
  alias: string;
  deploymentId: string;
  createdAt: number;
}

export interface AliasListResponse {
  aliases: AliasItem[];
  pagination?: { count: number; next: number | null };
}

export interface DeploymentSummary {
  id: string;
  url: string;
  state: string;
  target: string;
  createdAt: number;
  projectId: string;
  meta?: {
    githubCommitSha?: string;
    githubCommitMessage?: string;
  };
}

export interface DeploymentListResponse {
  deployments: DeploymentSummary[];
  pagination?: { count: number; next: number | null };
}

export interface DeploymentDetail {
  id: string;
  url: string;
  state: string;
  target: string;
  createdAt: number;
  projectId: string;
  meta?: {
    githubCommitSha?: string;
    githubCommitMessage?: string;
    githubCommitRef?: string;
  };
  alias?: string[];
}

export interface StableDeploymentDetail {
  id: string;
  url: string;
  state: string;
  createdAt: number;
  commitSha: string;
  commitMessage: string;
  commitRef: string;
  aliases: string[];
}
