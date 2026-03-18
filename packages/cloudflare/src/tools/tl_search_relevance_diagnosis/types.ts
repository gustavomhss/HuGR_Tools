import type { SearchRelevanceDiagnosisParams } from "./schema.js";

export type { SearchRelevanceDiagnosisParams };

export interface AiSearchResultItem {
  id: string;
  score: number;
  content: string;
  metadata: Record<string, unknown>;
}

export interface AiSearchResponse {
  result: {
    data: AiSearchResultItem[];
    total: number;
  };
}

export interface AiSearchStatsResponse {
  result: {
    num_documents: number;
    num_indexed_chunks: number;
    embedding_model: string;
    status: string;
  };
}

export interface VectorizeMatch {
  id: string;
  score: number;
  values: number[];
  metadata: Record<string, unknown>;
}

export interface VectorizeQueryResponse {
  result: {
    matches: {
      matches: VectorizeMatch[];
      count: number;
    };
  };
}

export interface MetadataIndexItem {
  propertyName: string;
  indexType: string;
}

export interface VectorizeMetadataListResponse {
  result: MetadataIndexItem[];
}

export interface VectorizeIndexItem {
  name: string;
  dimensions: number;
  metric: string;
  vectorsCount: number;
  created_on: string;
}

export interface VectorizeIndexListResponse {
  result: VectorizeIndexItem[];
}

export interface DiagnosisIssue {
  issue: string;
  severity: string;
  detected: boolean;
  detail: string;
  remediation: string;
}
