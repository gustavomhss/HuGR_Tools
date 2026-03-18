import type { PlatformIncidentTriageParams } from "./schema.js";

// Re-export params type
export type { PlatformIncidentTriageParams };

// ─── API response types ──────────────────────────────────────────

export interface WorkerScript {
  id: string;
  script_name?: string;
  modified_on: string;
  etag?: string;
  usage_model?: string;
}

export interface QueueConsumerSettings {
  batch_size: number;
  max_retries: number;
  max_wait_time_ms: number;
}

export interface QueueProducer {
  script: string;
  environment: string;
}

export interface QueueConsumer {
  script: string;
  environment: string;
  settings: QueueConsumerSettings;
}

export interface QueueHealth {
  type: "queue";
  queue_id: string;
  queue_name: string;
  created_on: string;
  modified_on: string;
  producers: QueueProducer[];
  consumers: QueueConsumer[];
  producers_total_count: number;
  consumers_total_count: number;
}

export interface D1Health {
  type: "d1";
  uuid: string;
  name: string;
  created_at: string;
  version: string;
  num_tables: number;
  file_size: number;
}

export interface WorkflowHealth {
  type: "workflow";
  name: string;
  class_name: string;
  script_name: string;
  created_on: string;
  modified_on: string;
  id: string;
}

export type PrimitiveHealth = QueueHealth | D1Health | WorkflowHealth;

export interface WorkflowInstance {
  id: string;
  created_on: string;
  modified_on: string;
  workflow_id: string;
  version_id: string;
  status: string;
  error: string;
}

export interface DeploymentAnnotations {
  "workers/triggered_by"?: string;
  "workers/message"?: string;
}

export interface DeploymentItem {
  id: string;
  number: number;
  annotations?: DeploymentAnnotations;
  created_on: string;
  author_id: string;
}

// ─── Transformation result types ────────────────────────────────

export interface EnrichedWorker {
  script_name: string;
  lastDeployment: DeploymentItem | null;
}

export interface IncidentAssessment {
  severity: "CRITICAL" | "DEGRADED" | "NOMINAL";
  isolation: "PLATFORM_WIDE" | "ISOLATED";
  affectedCount: number;
  primitiveType: string;
  primitiveId: string;
}

