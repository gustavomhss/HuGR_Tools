// APM tool descriptions — 17 Sentry-style descriptions (400+ chars each)
// Per PHASE2_SPEC section 4.2, G7 gate

import type { ToolName } from "../schemas/index.js";

export const TOOL_DESCRIPTIONS: Record<ToolName, string> = {
  trace_search: `Search distributed traces across your Datadog APM instrumented services. Filters by service name, resource/endpoint, status (ok/error), minimum duration, environment, and timeframe. Returns matching traces as CSV with trace_id, service, resource, status, duration_ms, and timestamp columns. Use this tool first to find traces, then use trace_detail or trace_map for deeper analysis. FREE tier — no subscription required. Supports pagination via the limit parameter (1-50, default 10). Timeframes: 5m, 15m, 1h, 6h, 24h.`,

  trace_detail: `Retrieve the full span tree for a specific distributed trace by its trace_id. Returns a YAML hierarchy showing every span in the trace: service, resource, duration, status, and metadata. Use this after trace_search to understand the full request flow across services. Shows parent-child relationships between spans, helping you identify which service or operation contributed most to latency. FREE tier — no subscription required. Requires a valid trace_id from a previous trace_search result or Datadog APM UI.`,

  apm_service_list: `List all APM-instrumented services in a Datadog environment. Returns CSV with service name, type (web/db/cache/custom), language (go/python/java/etc), and framework columns. Use this to discover available services before running trace_search or other APM tools. Filters by environment (production/staging/development, default: production). FREE tier — no subscription required. The service names returned here are valid inputs for the 'service' parameter in all other APM tools.`,

  span_analysis: `Analyze span type distribution for a service. Aggregates spans by type (web, db, cache, http, custom) and computes count, average duration, and percentage of total. Returns CSV with span_type, count, avg_duration_ms, pct_of_total columns. Useful for understanding where a service spends its time: database queries, HTTP calls, cache lookups, or internal processing. PRO tier required. Supports concise/detailed output modes and configurable timeframes.`,

  service_operations: `List all operations (resources/endpoints) for a service with performance metrics. Aggregates by resource_name and computes request count, p99 latency, throughput (rpm), and error rate. Returns CSV with resource, requests, p99_ms, throughput_rpm, error_rate_pct columns sorted by request volume. Use this to identify the busiest and slowest endpoints in a service. PRO tier required. Supports concise/detailed output modes and configurable timeframes (5m to 24h).`,

  trace_errors: `Search for error traces in a service, optionally filtered by resource/endpoint. Returns CSV with trace_id, resource, error_type, error_message, timestamp, and duration_ms columns. Groups errors by type to show the most frequent error patterns. Use this to investigate error spikes or recurring failures in a specific service. PRO tier required. Combine with trace_detail to see the full span tree of an error trace and identify the failing component.`,

  latency_breakdown: `Break down where latency is spent in a service by span type. Aggregates span durations by type (db, http, cache, custom) and computes total time, average, count, and percentage contribution. Returns YAML with per-type breakdown. Use this to understand whether latency is dominated by database queries, external HTTP calls, or internal processing. PRO tier required. Optionally filter by resource/endpoint to focus on a specific operation.`,

  trace_comparison: `Compare two traces side-by-side to understand performance differences. Fetches full span trees for both trace_id_a and trace_id_b and computes deltas: duration difference, span count difference, and services unique to each trace. Returns YAML with trace_a summary, trace_b summary, and delta section. Use this to compare a slow trace against a fast baseline to identify what changed. PRO tier required. Both trace IDs must be valid.`,

  p99_deep_dive: `Deep dive into p99 latency contributors for a service. Aggregates spans by resource and computes p99 and p50 latencies, the p99/p50 ratio (spike indicator), and each resource's contribution to overall p99. Returns CSV with resource, p99_ms, p50_ms, p99_p50_ratio, contribution_pct columns. High p99/p50 ratios indicate intermittent slowness. PRO tier required. Optionally filter by resource/endpoint for focused analysis.`,

  trace_outliers: `Detect statistical outlier traces for a service. Computes mean and standard deviation of trace durations, then finds traces exceeding the configured sigma threshold (2-5, default 3). Returns CSV with trace_id, resource, duration_ms, sigma_deviation, timestamp columns. Use this to find abnormally slow requests that may indicate infrastructure issues or edge-case code paths. PRO tier required. Adjustable threshold for sensitivity control.`,

  slow_db_queries: `Find slow database queries within a service's traces. Searches for spans of type 'sql' with durations exceeding the optional min_duration_ms threshold. Returns CSV with trace_id, db_type, query_summary, duration_ms, timestamp columns. Use this to identify N+1 queries, missing indexes, or expensive JOINs. PRO tier required. The query_summary is truncated and sanitized — full queries are available in Datadog APM. Combine with trace_detail for full context.`,

  external_calls: `Analyze external HTTP calls made by a service. Aggregates outbound HTTP spans by destination host and computes request count, average latency, and error rate. Returns CSV with host, requests, avg_latency_ms, error_rate_pct columns sorted by request volume. Use this to identify slow or unreliable third-party dependencies. PRO tier required. Helps answer "which external service is slowing us down?" during incident triage.`,

  service_entry_spans: `List entry-point operations for a service with performance metrics. Filters for top-level spans (entry points) and aggregates by resource name, computing request count, average duration, and error rate. Returns CSV with resource, requests, avg_duration_ms, error_rate_pct columns. Use this to understand how traffic enters a service and which entry points have the highest error rates or latency. PRO tier required. Supports configurable timeframes.`,

  trace_map: `Visualize the service dependency graph for a specific trace. Fetches all spans in a trace and builds a directed graph showing which services call which, with call counts and durations. Returns YAML with nodes (service, resource, duration) and edges (from, to, call_count). Shows the critical path through the trace. Use this for architecture visualization and to understand request flow. PRO tier required. Requires a valid trace_id.`,

  error_tracking_issues: `List error tracking issues for a service, grouped by error type and message. Searches error spans and groups by error.message to show unique error types with occurrence count, first/last seen timestamps, and affected services. Returns CSV with error_type, message, count, first_seen, last_seen, services_affected columns. Optionally filter by status (open/resolved). PRO tier required. Use this for error triage and prioritization.`,

  span_metrics: `List all span-based custom metrics configured in Datadog APM. Returns CSV with metric_id, filter query, group_by tags, and compute type (count/distribution/etc). Use this to audit your APM metric generation rules and understand what custom metrics are being extracted from traces. PRO tier required. No service parameter needed — returns org-wide configuration. Useful for cost optimization and metric governance.`,

  apm_retention_filters: `List all APM retention filters configured in your Datadog organization. Returns CSV with filter name, filter query, retention rate percentage, and enabled status. Use this to understand your trace retention strategy and identify potential cost savings. PRO tier required. Shows which traces are being kept and at what sampling rate. Useful for capacity planning and compliance auditing of trace data retention policies.`,
};

export const SAFETY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
} as const;
