import type { PipelineInfrastructureSurveyParams } from "./schema.js";

export type { PipelineInfrastructureSurveyParams };

// ─── Intermediate computation types ──────────────────────────────

export interface EnrichedQueue {
  queue_id: string;
  queue_name: string;
  producers_count: number;
  consumers_count: number;
  created_on: string;
  has_dlq: boolean;
  dlq_name: string | null;
  batch_size: number | null;
  max_retries: number | null;
  max_wait_time_ms: number | null;
  visibility_timeout_ms: number | null;
  detail_available: boolean;
}

export interface TransformedPipeline {
  id: string;
  name: string;
  source_types: string[];
  source_formats: string[];
  transforms_count: number;
  transform_scripts: string[];
  destination_type: string | null;
  destination_bucket: string | null;
  destination_prefix: string | null;
}

export interface TransformedR2Bucket {
  name: string;
  creation_date: string;
  location: string | null;
  storage_class: string;
}

export interface EnrichedHyperdrive {
  id: string;
  name: string;
  origin_host: string | null;
  origin_port: number | null;
  origin_scheme: string | null;
  origin_database: string | null;
  origin_user: string | null;
  caching_disabled: boolean;
  cache_max_age: number | null;
  cache_stale_while_revalidate: number | null;
  has_mtls: boolean;
  mtls_ca_certificate_id: string | null;
  detail_available: boolean;
}

export interface TransformedWorker {
  id: string;
  usage_model: string | null;
  created_on: string;
  modified_on: string;
  logpush: boolean;
  placement_mode: string | null;
  has_queue_binding: boolean;
  has_r2_binding: boolean;
  has_hyperdrive_binding: boolean;
  pipeline_bindings: string[];
}

export interface InfrastructureSummary {
  total_queues: number;
  total_pipelines: number;
  total_r2_buckets: number;
  total_hyperdrive_configs: number;
  total_pipeline_workers: number;
  queues_with_dlq: number;
  queues_with_consumers: number;
  pipelines_with_transforms: number;
  r2_locations: string[];
  hyperdrive_schemes: string[];
  workers_with_multiple_bindings: number;
}
