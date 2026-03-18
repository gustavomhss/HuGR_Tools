import type { DeploymentReadinessCheckParams } from "./schema.js";

export type { DeploymentReadinessCheckParams };

// ─── API Response Types ───────────────────────────────────────────

export interface WorkerScript {
  id: string;
  script: string;
  etag: string;
  created_on: string;
  modified_on: string;
}

export interface WorkerBinding {
  name: string;
  type: string;
  namespace_id?: string;
  id?: string;
  bucket_name?: string;
  class_name?: string;
  service?: string;
  text?: string;
}

export interface WorkerSettingsResult {
  bindings: WorkerBinding[];
  placement?: { mode: string };
  tail_consumers?: Array<{ service: string; environment: string }>;
  logpush?: boolean;
  compatibility_date?: string;
  compatibility_flags?: string[];
}

export interface KvNamespace {
  id: string;
  title: string;
  supports_url_encoding: boolean;
}

export interface D1Database {
  uuid: string;
  name: string;
  created_at: string;
  version: string;
  num_tables: number;
  file_size: number;
}

export interface R2Bucket {
  name: string;
  creation_date: string;
  location: string;
}

export interface SecretsStoreItem {
  id: string;
  name: string;
  created_at: string;
  modified_at: string;
}

export interface PagesProjectInfo {
  id: string;
  name: string;
  subdomain: string;
  domains: string[];
  source?: {
    type: string;
    config?: { owner: string; repo_name: string; production_branch: string };
  };
  build_config?: {
    build_command: string;
    destination_dir: string;
    root_dir: string;
  };
  latest_deployment?: {
    id: string;
    created_on: string;
    stage?: { name: string; status: string };
  };
}

// ─── Transformation Types ─────────────────────────────────────────

export interface WorkerMeta {
  id: string;
  script: string;
  etag: string;
  created_on: string;
  modified_on: string;
}

export interface KvBinding {
  name: string;
  namespace_id: string;
}

export interface D1Binding {
  name: string;
  id: string;
}

export interface R2Binding {
  name: string;
  bucket_name: string;
}

export interface SecretBinding {
  name: string;
}

export interface BindingsMeta {
  compatibility_date: string | null;
  placement_mode: string | null;
  logpush: boolean | null;
}

export interface WorkerBindings {
  kv: KvBinding[];
  d1: D1Binding[];
  r2: R2Binding[];
  secrets: SecretBinding[];
  meta: BindingsMeta;
}

export interface KvInventoryItem {
  id: string;
  title: string;
  binding_name: string;
}

export interface D1InventoryItem {
  uuid: string;
  name: string;
  binding_name: string;
  num_tables: number;
}

export interface R2InventoryItem {
  name: string;
  binding_name: string;
  creation_date: string;
  location: string;
}

export interface SnapshotBindings {
  kv: KvInventoryItem[];
  d1: D1InventoryItem[];
  r2: R2InventoryItem[];
  secrets: SecretBinding[];
  meta: BindingsMeta;
}

export interface DeploymentSnapshot {
  captured_at: string;
  deployment_target: string;
  deployment_type: string;
  worker: WorkerMeta | null;
  bindings: SnapshotBindings;
  secrets_stores: SecretsStoreItem[];
  pages_project: PagesProjectInfo | null;
}

export interface EntityDiff<T> {
  added: T[];
  removed: T[];
  changed: T[];
  unchanged: T[];
}

export interface WorkerMetaDiff {
  etag_changed: boolean;
  compatibility_date_changed: boolean;
}

export interface DiffResult {
  kv: EntityDiff<KvInventoryItem>;
  d1: EntityDiff<D1InventoryItem>;
  r2: EntityDiff<R2InventoryItem>;
  secrets_stores: EntityDiff<SecretsStoreItem>;
  worker_meta: WorkerMetaDiff;
}

export interface ExpectedChange {
  entity: string;
  name: string;
  change_type: "added" | "removed" | "changed";
}

export interface ValidationResult {
  verified: ExpectedChange[];
  missing: ExpectedChange[];
  unexpected: { entity: string; name: string; change_type: string }[];
}

