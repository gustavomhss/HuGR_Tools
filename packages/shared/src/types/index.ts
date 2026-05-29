// SS-002: Shared types — matches spec P07 contracts

export type Tier = "free" | "pro" | "team" | "enterprise";

export interface User {
  id: string;
  email: string;
  tier: Tier;
  apiKey: string;  // DD-API-KEY (32 hex), never stored
  appKey: string;  // DD-APP-KEY (40 hex), never stored
  ddSite?: string; // e.g. "us5.datadoghq.com" — defaults to datadoghq.com
}

export interface Subscription {
  tier: Tier;
  callsRemaining: number;
  validUntil: number; // Unix timestamp ms
}

export interface ToolResult {
  content: string;
  hints: string[];
  pagination?: PaginationInfo;
}

export interface PaginationInfo {
  /** Total items available across all pages (if known). */
  totalItems?: number;
  /** Items included in this response. */
  shownItems?: number;
  /** Current offset/cursor. */
  offset?: number | string;
  /** Cursor / token to request the next page. */
  nextCursor?: string;
  /** Whether more items exist after this page. */
  hasMore?: boolean;
}

export interface ToolError {
  error: string;       // Machine-readable snake_case code
  message: string;     // Human-readable with context
  hint: string;        // Next action or alternative tool
  suggestions?: string[];
}

export interface ServiceInfo {
  name: string;
  owner?: string;
  tier?: string;
  tags?: Record<string, string>;
}

export interface ChangeEvent {
  timestamp: number;
  type: "deploy" | "config_change" | "feature_flag" | "monitor_alert" | "incident";
  description: string;
  source: string;
  service?: string;
  correlation?: string;
}

export interface SpanData {
  traceId: string;
  spanId: string;
  service: string;
  resource: string;
  duration: number;
  timestamp: number;
  meta?: Record<string, string>;
}

export interface MetricData {
  metric: string;
  value: number;
  timestamp: number;
  tags?: Record<string, string>;
}

export interface QuotaState {
  used: number;
  limit: number;
  resetAt: number; // Unix timestamp ms
}

export interface UserPrefs {
  defaultService?: string;
  defaultEnvironment?: "production" | "staging" | "development";
  detailLevel?: "concise" | "detailed";
}

export interface CachedData<T> {
  data: T;
  cachedAt: number;  // Unix timestamp ms
  ttl: number;       // Seconds
  stale: boolean;
}

export type DetailLevel = "concise" | "detailed";
export type Environment = "production" | "staging" | "development";

export type DatadogApiName =
  | "metrics"
  | "spans"
  | "events"
  | "monitors"
  | "slo"
  | "service_catalog"
  | "incidents"
  | "dora"
  | "logs"
  | "usage_metering"
  | "apm_config"
  | "logs_config"
  | "monitor_config"
  | "downtimes"
  | "slo_corrections"
  | "dashboards"
  | "dashboard_lists"
  | "embeds";
