import type { CrawlFailureDiagnosisParams } from "./schema.js";

// Re-export params type
export type { CrawlFailureDiagnosisParams };

// ─── API response types ──────────────────────────────────────────

export interface CrawlJobConfig {
  start_url: string;
  max_depth: number;
  allow_external: boolean;
  crawl_budget: number;
  timeout: number;
  render_wait: number;
}

export interface CrawlJobError {
  url: string;
  error: string;
  status_code: number;
}

export interface CrawlJobPage {
  url: string;
  status: number;
  error: string | null;
}

export interface CrawlJobMetadata {
  created_at: string;
  started_at: string;
  completed_at: string;
  total_pages: number;
  failed_pages: number;
}

export interface CrawlJobResult {
  id: string;
  status: string;
  config: CrawlJobConfig;
  pages: CrawlJobPage[];
  errors: CrawlJobError[];
  metadata: CrawlJobMetadata;
}

export interface CrawlJobResponse {
  result: CrawlJobResult;
  success: boolean;
  errors: unknown[];
}

// ─── Transformation output types ─────────────────────────────────

export interface ErrorSummaryEntry {
  errorMessage: string;
  count: number;
  affectedUrls: string[];
  statusCodes: number[];
}

export interface ConfigDiffEntry {
  parameter: string;
  failedValue: string;
  successfulValue: string;
}

export interface RootCauseAnalysis {
  category: "BOT_PROTECTION" | "RENDERING_TIMEOUT" | "CONFIG_DIVERGENCE" | "UNKNOWN";
  explanation: string;
  recommendation: string;
}
