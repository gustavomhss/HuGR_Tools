import type { EmbeddingReadinessCheckParams } from "./schema.js";

export type { EmbeddingReadinessCheckParams };

// ─── API response shapes ──────────────────────────────────────────

export interface WorkersAiModel {
  id: string;
  name: string;
  task: { id: string; name: string };
  description: string;
  properties: { max_input_tokens?: number; output_dimensions?: number };
  tags: string[];
}

export interface VectorizeIndexItem {
  name: string;
  description: string;
  config: { dimensions: number; metric: string };
  created_on: string;
  modified_on: string;
}

export interface IndexInfoResult {
  vectorsCount: number;
  processedUpToDatetime: string | null;
  processedUpToMutation: string | null;
}

export interface QueryMatch {
  id: string;
  score: number;
  values: number[];
  metadata: Record<string, unknown>;
}

// ─── Derived / display types ──────────────────────────────────────

export interface ModelCompatibility {
  name: string;
  output_dimensions: number | null;
  compatibility: "COMPATIBLE" | "INCOMPATIBLE" | "UNKNOWN";
}

export interface IndexStats {
  vectorsCount: number;
  processedUpToDatetime: string;
  readinessStatus: "POPULATED" | "EMPTY";
}

export interface SimilarityValidation {
  matchCount: number;
  matches: Array<{ id: string; score: number }>;
  topScore: number;
  quality: "HIGH" | "MEDIUM" | "LOW";
}

export interface IndexInventoryRow {
  name: string;
  dimensions: number;
  metric: string;
  created_on: string;
}

export interface ReadinessReport {
  models: ModelCompatibility[];
  indexInventory: IndexInventoryRow[];
  indexStats: IndexStats;
  similarityValidation: SimilarityValidation | null;
  compatibleModelCount: number;
  overallStatus: "READY" | "NOT_READY_EMPTY_INDEX" | "NOT_READY_NO_COMPATIBLE_MODEL";
}
