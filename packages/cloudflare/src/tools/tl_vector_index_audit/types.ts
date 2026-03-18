import type { VectorIndexAuditParams } from "./schema.js";

// Re-export params type
export type { VectorIndexAuditParams };

// ─── API response shapes ─────────────────────────────────────────

export interface VectorizeIndexConfig {
  dimensions: number;
  metric: string;
}

export interface VectorizeIndexRaw {
  name: string;
  description: string;
  config: VectorizeIndexConfig;
  created_on: string;
  modified_on: string;
}

export interface VectorizeIndexListResponse {
  result: VectorizeIndexRaw[];
  result_info: {
    count: number;
    page: number;
    per_page: number;
    total_count: number;
  };
}

export interface VectorizeIndexInfoResult {
  vectorsCount: number;
  processedUpToDatetime: string;
  processedUpToMutation: string;
}

export interface VectorizeIndexInfoResponse {
  result: VectorizeIndexInfoResult | null;
}

export interface AiSearchInstanceRaw {
  id: string;
  name: string;
  created_at: string;
  modified_at: string;
}

export interface AiSearchListResponse {
  result: AiSearchInstanceRaw[];
  result_info: {
    count: number;
    total_count: number;
  };
}

export interface AiSearchDetailConfig {
  vectorize_index_name?: string;
}

export interface AiSearchDetailResult {
  id: string;
  name: string;
  vectorize_index_name?: string;
  embedding_model?: string;
  config?: AiSearchDetailConfig;
  created_at: string;
  modified_at: string;
}

export interface AiSearchDetailResponse {
  result: AiSearchDetailResult | null;
}

// ─── Working types ───────────────────────────────────────────────

export interface IndexWithCategory extends VectorizeIndexRaw {
  vectorsCount: number | null;
  category: "active" | "deprecated" | "orphaned";
  referencedBy: string[];
}

export interface AiSearchInstanceDetail extends AiSearchInstanceRaw {
  vectorize_index_name: string | null;
  embedding_model: string | null;
}

// ─── Aggregate type ──────────────────────────────────────────────

export interface Summary {
  totalCount: number;
  activeCount: number;
  deprecatedCount: number;
  orphanedCount: number;
  totalVectorsCount: number;
  orphanedVectorsCount: number;
}
