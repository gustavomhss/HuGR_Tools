import type { WorkerDependencyDiagnosisParams } from "./schema.js";

export type { WorkerDependencyDiagnosisParams };

// ─── Raw API response types ──────────────────────────────────────

export interface WorkerBinding {
  type: string;
  name: string;
  id?: string;
  namespace_id?: string;
}

export interface WorkerSettingsResult {
  bindings: WorkerBinding[];
  compatibility_date?: string;
  compatibility_flags?: string[];
  logpush?: boolean;
  usage_model?: string;
}

export interface WorkerSettingsResponse {
  result: WorkerSettingsResult;
}

export interface RawDeploymentAnnotations {
  "workers/message"?: string;
  "workers/triggered_by"?: string;
  "workers/rollback_from"?: string;
}

export interface RawDeploymentMetadata {
  author_id?: string;
  author_email?: string;
  created_on: string;
  source?: string;
}

export interface RawDeploymentVersion {
  version_id: string;
  percentage: number;
}

export interface RawDeployment {
  id: string;
  number: number;
  annotations?: RawDeploymentAnnotations;
  metadata: RawDeploymentMetadata;
  versions: RawDeploymentVersion[];
}

export interface WorkerDeploymentsResult {
  deployments: RawDeployment[];
}

export interface WorkerDeploymentsResponse {
  result: WorkerDeploymentsResult;
}

export interface D1DatabaseResult {
  uuid: string;
  name: string;
  version: string;
  num_tables: number;
  file_size: number;
  created_at: string;
  modified_at: string;
}

export interface D1DatabaseResponse {
  result?: D1DatabaseResult;
}

export interface KvNamespaceResult {
  id: string;
  title: string;
  supports_url_encoding: boolean;
}

export interface KvNamespaceResponse {
  result?: KvNamespaceResult;
}

// ─── Intermediate types ──────────────────────────────────────────

export interface D1BindingEntry {
  binding_name: string;
  id: string;
  type: "d1";
}

export interface KvBindingEntry {
  binding_name: string;
  namespace_id: string;
  type: "kv_namespace";
}

export interface BindingMapResult {
  d1Bindings: D1BindingEntry[];
  kvBindings: KvBindingEntry[];
  d1BindingMissing: boolean;
  kvBindingMissing: boolean;
}

export interface DeploymentEntry {
  deployment_id: string;
  deployment_number: number;
  created_on: string;
  author_email: string;
  source: string;
  triggered_by: string;
  version_id: string;
  rollback_from: string | null;
}

export interface RollbackTarget {
  version_id: string;
  deployment_id: string;
  created_on: string;
}

export interface DiagnosisResult {
  root_cause: "CODE_REGRESSION" | "BINDING_MISCONFIGURATION" | "INFRASTRUCTURE_DEGRADATION";
  confidence: "HIGH" | "MEDIUM" | "LOW";
  recommended_action: string;
  latest_deployment: DeploymentEntry | null;
  rollback_target: RollbackTarget | null;
}

export interface BindingHealthRow {
  binding_name: string;
  type: string;
  id_or_namespace_id: string;
  status: string;
  detail: string;
}
