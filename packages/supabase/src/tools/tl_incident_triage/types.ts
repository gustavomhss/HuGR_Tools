import type { IncidentTriageParams } from "./schema.js";

export type { IncidentTriageParams };

// ─── API response types ───────────────────────────────────────────

export interface AnalyticsRow {
  timestamp: string;
  total_requests: number;
  "2xx_count": number;
  "4xx_count": number;
  "5xx_count": number;
}

export interface LogMetadata {
  status_code: number;
  method: string;
  path: string;
  response_time_ms: number;
}

export interface LogEntry {
  id: string;
  timestamp: string;
  event_message: string;
  metadata?: LogMetadata[];
}

export interface FunctionStat {
  function_id: string;
  execution_count: number;
  error_count: number;
  avg_duration_ms: number;
  p99_duration_ms: number;
}

export interface EdgeFunctionItem {
  slug: string;
  name: string;
  status: string;
  version: number;
  verify_jwt: boolean;
  created_at: string;
}

// ─── Intermediate / enriched types ───────────────────────────────

export interface EnrichedErrorEntry {
  id: string;
  timestamp: string;
  event_message: string;
  status_code: number | null;
  method: string | null;
  path: string | null;
  response_time_ms: number | null;
  matched_function: { slug: string; name: string; status: string } | null;
}

export interface JoinedFunctionStat {
  function_id: string;
  execution_count: number;
  error_count: number;
  avg_duration_ms: number;
  p99_duration_ms: number;
  error_rate: number;
  performance_status: string;
  name: string;
  status: string;
  version: number | null;
  verify_jwt: boolean | null;
}

export interface RequestCounts {
  totalRequests: number;
  errorCount: number;
  successCount: number;
}

export interface SeverityAssessment {
  globalErrorRate: number;
  globalSeverity: string;
  totalRequests: number;
  errorCount: number;
  successCount: number;
}
