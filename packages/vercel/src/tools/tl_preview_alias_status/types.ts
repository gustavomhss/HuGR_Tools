import type { PreviewAliasStatusParams } from "./schema.js";

export type { PreviewAliasStatusParams };

// ─── API response shapes ─────────────────────────────────────────

export interface DeploymentListItem {
  uid: string;
  id?: string;
  url: string;
  state: string;
  createdAt: number;
  projectId: string;
  meta: {
    githubCommitRef?: string;
    githubCommitSha?: string;
    githubCommitMessage?: string;
  };
  target: string | null;
}

export interface DeploymentListResponse {
  deployments: DeploymentListItem[];
  pagination?: { count: number; next: number | null };
}

export interface DeploymentDetailResponse {
  uid: string;
  id?: string;
  url: string;
  state: string;
  createdAt: number;
  buildingAt?: number;
  readyAt?: number;
  projectId: string;
  target: string | null;
  meta: {
    githubCommitRef?: string;
    githubCommitSha?: string;
    githubCommitMessage?: string;
    githubCommitAuthorName?: string;
  };
  alias?: string[];
  aliasAssigned?: boolean;
}

export interface AliasItem {
  id: string;
  alias: string;
  deploymentId: string;
  createdAt: number;
}

export interface AliasListResponse {
  aliases: AliasItem[];
}

export interface AliasDetail {
  uid: string;
  alias: string;
  deploymentId: string;
  createdAt: number;
}

// ─── Transformed / internal models ──────────────────────────────

export interface DeploymentInfo {
  id: string;
  url: string;
  state: string;
  createdAt: string;
  readyAt: string | null;
  branch: string;
  commitSha: string;
  commitMessage: string;
  commitAuthor: string | null;
  target: string;
  aliasAssigned: boolean;
}

export interface AssignedAlias {
  alias: string;
  deploymentId: string;
  createdAt: string;
}

export type AliasAvailability =
  | { status: "UNASSIGNED"; desiredAlias: string }
  | { status: "ALREADY_ASSIGNED_TO_THIS_DEPLOYMENT"; desiredAlias: string }
  | { status: "OCCUPIED_BY_OTHER_DEPLOYMENT"; desiredAlias: string; currentDeploymentId: string };
