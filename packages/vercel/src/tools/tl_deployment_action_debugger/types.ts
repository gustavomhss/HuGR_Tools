import type { DeploymentActionDebuggerParams } from "./schema.js";

export type { DeploymentActionDebuggerParams };

export interface DeploymentAction {
  deploymentId: string;
  resourceId: string;
  action: string;
  status: string;
  createdAt: string;
  error: string | null;
}

export interface DeploymentActionsResponse {
  actions: DeploymentAction[];
}

export interface DeploymentMeta {
  githubCommitRef?: string;
  githubCommitSha?: string;
  githubRepo?: string;
}

export interface DeploymentResponse {
  id: string;
  url: string;
  state: string;
  projectId: string;
  createdAt: number;
  target: string;
  meta: DeploymentMeta;
  readyAt: number | null;
  errorMessage: string | null;
}
