import type { BuildPipelineInvestigationParams } from "./schema.js";

export type { BuildPipelineInvestigationParams };

// ─── API response shapes ──────────────────────────────────────────

export interface DeploymentStage {
  name: string;
  status: string;
  started_on: string;
  ended_on: string;
}

export interface DeploymentTriggerMetadata {
  commit_hash: string;
  commit_message: string;
  branch: string;
}

export interface Deployment {
  id: string;
  short_id: string;
  environment: string;
  created_on: string;
  url: string;
  latest_stage: {
    name: string;
    status: string;
    ended_on: string;
  };
  stages: DeploymentStage[];
  deployment_trigger: {
    type: string;
    metadata: DeploymentTriggerMetadata;
  };
  build_config: {
    build_command: string;
    destination_dir: string;
  };
}

export interface DeploymentDetail {
  id: string;
  short_id: string;
  environment: string;
  created_on: string;
  url: string;
  latest_stage: {
    name: string;
    status: string;
    ended_on: string;
  };
  stages: DeploymentStage[];
  deployment_trigger: {
    type: string;
    metadata: DeploymentTriggerMetadata;
  };
  build_config: {
    build_command: string;
    destination_dir: string;
    root_dir?: string;
  };
  env_vars: Record<string, unknown>;
}

export interface BuildLogEntry {
  id: string;
  timestamp: string;
  message: string;
  severity: string;
}

export interface PagesProjectRaw {
  id?: string;
  name?: string;
  subdomain?: string;
  domains?: string[];
  source?: {
    type?: string;
    config?: {
      owner?: string;
      repo_name?: string;
      production_branch?: string;
    };
  };
  build_config?: {
    build_command?: string;
    destination_dir?: string;
    root_dir?: string;
  };
  deployment_configs?: {
    production?: {
      env_vars?: Record<string, unknown>;
      compatibility_date?: string;
      compatibility_flags?: string[];
    };
    preview?: {
      env_vars?: Record<string, unknown>;
    };
  };
  latest_deployment?: {
    id?: string;
    url?: string;
    environment?: string;
  };
}

// ─── Intermediate / computed types ───────────────────────────────

export interface LatestFailedDeployment {
  id: string;
  short_id: string;
  created_on: string;
  environment: string;
  url: string;
  commitHash: string;
  commitMessage: string;
  branch: string;
  stages: DeploymentStage[];
  buildCommand: string;
  destinationDir: string;
  envVarKeys: string[];
}

export interface ProjectConfig {
  name: string;
  buildCommand: string;
  destinationDir: string;
  rootDir: string;
  envVarKeys: string[];
  compatibilityDate: string;
  productionBranch: string;
}

export interface PatternAnalysis {
  consecutiveFailureCount: number;
  failedStageNames: string[];
  isMultipleCommits: boolean;
  timestamps: string[];
}

export interface ConfigComparison {
  tokenExpired: boolean;
  missingEnvVars: string[];
  configDrift: boolean;
  failedStageNames: string[];
}

export interface Diagnosis {
  type: string;
  classification: string;
  fix: string;
}
