import type { CheckConfigAuditParams } from "./schema.js";

export type { CheckConfigAuditParams };

export interface ProjectInfo {
  id: string;
  name: string;
  framework: string;
  live: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface CheckConfig {
  id: string;
  name: string;
  status: string;
  conclusion: string | null;
  deploymentId: string | null;
  createdAt: number;
}

export interface GapMatrixEntry {
  checkName: string;
  referenceStatus: string;
  referenceConclusion: string | null;
  newProjectStatus: "PRESENT" | "MISSING";
  newProjectConclusion: string | null;
}

export interface DeploymentMeta {
  githubCommitRef?: string;
  githubCommitMessage?: string;
}

export interface DeploymentItem {
  id: string;
  url: string;
  state: string;
  createdAt: number;
  target: string | null;
  meta?: DeploymentMeta;
}

export interface RecentDeployment {
  id: string;
  url: string;
  state: string;
  createdAt: number;
  target: string | null;
  commitRef: string | null;
}
