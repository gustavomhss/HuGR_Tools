import type { BrokenEnvRecoveryCheckParams } from "./schema.js";

export type { BrokenEnvRecoveryCheckParams };

export interface EnvVarItem {
  id: string;
  key: string;
  value: string;
  type: string;
  target: string[];
  createdAt: number;
  updatedAt: number;
}

export interface EnvVarsResponse {
  envs: EnvVarItem[];
}

export interface ProjectResponse {
  id: string;
  name: string;
  framework: string | null;
  live: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface DeploymentSummary {
  uid: string;
  url: string;
  state: string;
  target: string;
  createdAt: number;
  meta: Record<string, unknown>;
}

export interface DeploymentsListResponse {
  deployments: DeploymentSummary[];
}

export interface DeploymentDetail {
  id: string;
  url: string;
  state: string;
  target: string;
  createdAt: number;
  ready: number;
  gitSource?: {
    ref: string;
    sha: string;
    type: string;
  };
  meta: Record<string, unknown>;
}

export interface EnvVarPresence {
  envVarPresent: boolean;
  matchedEnvVar: EnvVarItem | null;
  allProductionEnvVarKeys: string[];
  envVarType: string | null;
}

export interface ProjectState {
  projectId: string;
  projectName: string;
  framework: string;
  projectLive: boolean;
  updatedAt: number;
}

export interface DeploymentDiagnosis {
  deploymentAvailable: boolean;
  deploymentState: string;
  deploymentUrl: string | null;
  deploymentCreatedAt: number | null;
  gitBranch: string | null;
  gitSha: string | null;
  autoRedeployEligible: boolean;
}

export interface RecoveryReport {
  envVarPresent: boolean;
  envVarType: string | null;
  projectLive: boolean;
  deploymentState: string;
  autoRedeployEligible: boolean;
  actionItems: string[];
  diagnosisSeverity: string;
  actionCount: number;
}
