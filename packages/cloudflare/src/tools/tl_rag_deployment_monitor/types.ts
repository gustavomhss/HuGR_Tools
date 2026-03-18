import type { RagDeploymentMonitorParams } from "./schema.js";

export type { RagDeploymentMonitorParams };

// ─── API Response types ──────────────────────────────────────────

export interface AiSearchInstance {
  id: string;
  name: string;
  status: string;
  created: string;
  modified: string;
}

export interface AiSearchInstancesResponse {
  result: AiSearchInstance[];
  success: boolean;
  errors: unknown[];
  result_info?: { page: number; per_page: number; count: number; total_count: number };
}

export interface AiSearchInstanceDetail {
  id: string;
  name: string;
  status: string;
  config?: {
    embedding_model?: string;
    dimensions?: number;
  };
  created: string;
  modified: string;
}

export interface AiSearchInstanceDetailResponse {
  result: AiSearchInstanceDetail;
  success: boolean;
  errors: unknown[];
}

export interface AiSearchJob {
  id: string;
  status: string;
  type: string;
  created: string;
  modified: string;
  error?: string | null;
}

export interface AiSearchJobsResponse {
  result: AiSearchJob[];
  success: boolean;
  errors: unknown[];
  result_info?: { page: number; per_page: number; count: number; total_count: number };
}

export interface AiSearchStatsResult {
  document_count?: number;
  index_size?: number;
  last_updated?: string | null;
}

export interface AiSearchStatsResponse {
  result: AiSearchStatsResult | null;
  success: boolean;
  errors: unknown[];
}

export interface AiSearchSearchItem {
  id: string;
  content: string;
  score?: number;
  metadata?: {
    source?: string;
    title?: string;
  };
}

export interface AiSearchSearchResponse {
  result: {
    count: number;
    data: AiSearchSearchItem[];
  } | null;
  success: boolean;
  errors: unknown[];
}

export interface AiSearchChatChoice {
  index: number;
  message: { role: string; content: string };
  finish_reason: string;
}

export interface AiSearchCitation {
  id: string;
  score?: number;
  source: string;
}

export interface AiSearchChatResponse {
  result: {
    id: string;
    model: string;
    choices: AiSearchChatChoice[];
    usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
    citations?: AiSearchCitation[];
  } | null;
  success: boolean;
  errors: unknown[];
}

// ─── Computed types ──────────────────────────────────────────────

export interface InstanceConfig {
  id: string;
  name: string;
  status: string;
  embedding_model: string;
  dimensions: number | null;
  created: string;
  modified: string;
}

export interface JobSummary {
  total: number;
  completed: number;
  running: number;
  failed: number;
}

export interface IndexStats {
  document_count: number;
  index_size_bytes: number;
  index_size_human: string;
  last_updated: string | null;
}

export interface SearchResultItem {
  rank: number;
  id: string;
  score: string;
  title: string;
  source: string;
  content_preview: string;
}

export interface SearchResults {
  count: number;
  items: SearchResultItem[];
}

export interface CitationItem {
  id: string;
  score: string;
  source: string;
}

export interface TokenUsage {
  prompt: number;
  completion: number;
  total: number;
}

export interface ChatQuality {
  answer: string;
  finish_reason: string;
  citations_count: number;
  citations: CitationItem[];
  token_usage: TokenUsage | null;
}
