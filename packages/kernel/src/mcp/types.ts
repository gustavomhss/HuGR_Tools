// MCP server types — JSON-RPC envelopes and server configuration.

import type { IdentityProvider, User } from "../ports/identity.js";
import type { ToolModule } from "../tool/types.js";
import type { LogSink } from "./logging.js";
import type { MetricsSink } from "./metrics.js";
import type { RateLimitStrategy, PreAuthGateConfig } from "./rate-limit.js";

export interface RateLimitPolicy {
  windowMs: number;
  maxRequests: number;
}

/**
 * Default rate-limit policy applied when `config.rateLimit` is absent.
 * 100 requests per user per 60-second sliding window.
 * Override via `config.rateLimit` to loosen or tighten per-host.
 */
export const DEFAULT_RATE_LIMIT_POLICY: RateLimitPolicy = {
  windowMs: 60_000,
  maxRequests: 100,
};

/**
 * Shape of one audit-log event emitted after each authenticated tool call.
 * Hosts inject a real sink (Datadog, Analytics Engine, etc.) via `auditSink`.
 */
export interface AuditEvent {
  /** ISO-8601 timestamp of the event. */
  ts: string;
  /** Per-request unique identifier (UUID v4). Same value across all sink events for the same request. */
  requestId: string;
  /** Authenticated user id. */
  userId: string;
  /** User billing plan at call time. */
  plan: string;
  /** Tool that was invoked. */
  toolName: string;
  /** "ok" | "error" — whether the handler returned successfully. */
  status: "ok" | "error";
  /** Wall-clock time the handler took, in milliseconds. */
  durationMs: number;
  /**
   * Type of event. Absent on standard tool-call events for backwards compatibility.
   * Present on observability events: "rate_limited", "schema_rejected", "cb_state_change".
   */
  type?: "rate_limited" | "schema_rejected" | "cb_state_change" | "tool_call";
  /** Extra fields for typed events. */
  [key: string]: unknown;
}

export interface ServerConfig<TProvider> {
  name: string;
  version: string;
  identity: IdentityProvider;
  tools: ToolModule<any, TProvider>[];
  buildProvider: (user: User, env: Record<string, unknown>) => TProvider;
  rateLimit?: RateLimitPolicy;
  /**
   * Backend strategy for the per-user rate limiter. Default is `{ kind: "memory" }`
   * (process-local Map — single-isolate / local / tests; preserves legacy behaviour).
   *
   * For production on CF Workers, set `{ kind: "durable", binding: "<DO binding name>" }`
   * so the cap is enforced *globally* across all isolates (a closure-local Map is
   * per-isolate and bypassable — see docs/architecture/RATELIMIT.md). `{ kind: "kv", ... }`
   * gives a cheaper, best-effort (eventually consistent) global cap.
   *
   * When a `durable`/`kv` binding is absent from the request `env` (e.g. local dev),
   * the limiter degrades to per-instance memory limiting — never to no limiting.
   *
   * @example rateLimitStrategy: { kind: "durable", binding: "RATE_LIMITER" }
   */
  rateLimitStrategy?: RateLimitStrategy;
  /**
   * Pre-auth abuse gate. When set, a coarse per-source limit is applied BEFORE
   * `identity.authenticate` runs, so unauthenticated floods are blunted before the
   * (CPU / introspect) cost of auth. Uses the same `rateLimitStrategy` backend.
   * Pass `true` to enable with `DEFAULT_PRE_AUTH_GATE` (300 req / 60 s per source),
   * or a `PreAuthGateConfig` to tune. Default (absent / `false`): disabled.
   *
   * @example preAuthGate: true
   * @example preAuthGate: { windowMs: 60_000, maxRequests: 500 }
   */
  preAuthGate?: boolean | PreAuthGateConfig;
  /**
   * Maximum allowed request body size in bytes. Default is 1 MB (1_048_576 bytes).
   * Requests with a Content-Length header exceeding this limit are rejected with HTTP 413
   * before any further processing (auth, JSON parse, schema validation).
   *
   * Layer 1 of the DoS hardening strategy (W13-SCHEMA-CAPS). Pair with per-field
   * `.max()` caps on tool schemas (layer 2) for full coverage.
   *
   * @example maxRequestBodyBytes: 512_000  // 512 KB for strict environments
   */
  maxRequestBodyBytes?: number;
  corsHeaders?: string[];
  /**
   * Allowed CORS origins. Use `"*"` (the default) for development.
   * In production-like environments (NODE_ENV=production or CF Workers),
   * passing `"*"` emits a `console.warn`. Hosts must supply an explicit
   * allow-list for production deployments.
   *
   * @example corsOrigins: ["https://app.example.com", "https://staging.example.com"]
   */
  corsOrigins?: string[] | "*";
  /**
   * Sink for post-call audit events. Default is a no-op.
   * Each successful authenticated tool call emits one `AuditEvent`.
   * Inject a real sink to forward events to Datadog, Analytics Engine, etc.
   * May return a Promise — async rejections are caught and logged as warnings.
   *
   * @example auditSink: (e) => analyticsEngine.writeDataPoint({ ... })
   */
  auditSink?: (event: AuditEvent) => void | Promise<void>;
  /**
   * Structured log sink for tool-call events. Default is `nullLogSink` (no-op).
   * Each tool/call dispatch emits one `ToolCallLogEntry`.
   *
   * @example logSink: { write: (e) => console.log(JSON.stringify(e)) }
   */
  logSink?: LogSink;
  /**
   * Metrics sink for tool-call counters and histograms. Default is `nullMetricsSink` (no-op).
   * Emits: tool_calls counter, tool_errors counter (on error), tool_duration_ms histogram.
   *
   * @example metricsSink: { inc: (m, l) => ..., observe: (m, v, l) => ... }
   */
  metricsSink?: MetricsSink;
}

export interface ServerInstance {
  handleRequest(request: Request, env: Record<string, unknown>): Promise<Response>;
  listTools(): Array<{ name: string; description: string; inputSchema: unknown }>;
  /** Test-only — clears the in-memory rate-limit store for THIS server. Production must never call this. */
  _resetRateLimitStore(): void;
}

// JSON-RPC 2.0 envelopes

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  method: string;
  params?: Record<string, unknown>;
  id?: string | number | null;
}

export interface JsonRpcSuccess {
  jsonrpc: "2.0";
  id: string | number | null;
  result: unknown;
}

export interface JsonRpcError {
  jsonrpc: "2.0";
  id: string | number | null;
  error: {
    code: number;
    message: string;
    data?: unknown;
  };
}

export type JsonRpcResponse = JsonRpcSuccess | JsonRpcError;
