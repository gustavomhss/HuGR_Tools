import { z } from "zod";
import type { ToolModule } from "@hugr/kernel/tool";
import type { DatadogClient } from "./adapter/client.js";

// import all 17 handlers (alphabetical)
import { apmRetentionFiltersHandler } from "./tools/apmRetentionFilters.js";
import { apmServiceListHandler } from "./tools/apmServiceList.js";
import { errorTrackingIssuesHandler } from "./tools/errorTrackingIssues.js";
import { externalCallsHandler } from "./tools/externalCalls.js";
import { latencyBreakdownHandler } from "./tools/latencyBreakdown.js";
import { p99DeepDiveHandler } from "./tools/p99DeepDive.js";
import { serviceEntrySpansHandler } from "./tools/serviceEntrySpans.js";
import { serviceOperationsHandler } from "./tools/serviceOperations.js";
import { slowDbQueriesHandler } from "./tools/slowDbQueries.js";
import { spanAnalysisHandler } from "./tools/spanAnalysis.js";
import { spanMetricsHandler } from "./tools/spanMetrics.js";
import { traceComparisonHandler } from "./tools/traceComparison.js";
import { traceDetailHandler } from "./tools/traceDetail.js";
import { traceErrorsHandler } from "./tools/traceErrors.js";
import { traceMapHandler } from "./tools/traceMap.js";
import { traceOutliersHandler } from "./tools/traceOutliers.js";
import { traceSearchHandler } from "./tools/traceSearch.js";

// === Common field patterns ===
const serviceField = z.string().min(1).describe("Service name in Datadog");
const environmentField = z.enum(["production", "staging", "development"]).default("production").describe("Datadog environment");
const timeframeField = z.enum(["5m", "15m", "1h", "6h", "24h"]).default("1h").describe("Lookback window");
const detailField = z.enum(["concise", "detailed"]).default("concise").describe("Output detail level");

// === 1. trace_search (FREE) ===
export const TraceSearchInput = z.object({
  service: serviceField,
  resource: z.string().optional().describe("Resource/endpoint name filter"),
  status: z.enum(["ok", "error"]).optional().describe("Filter by span status"),
  min_duration_ms: z.number().optional().describe("Minimum trace duration in ms"),
  timeframe: timeframeField,
  environment: environmentField,
  limit: z.number().int().min(1).max(50).default(10).describe("Max traces to return"),
});
export type TraceSearchParams = z.infer<typeof TraceSearchInput>;

// === 2. trace_detail (FREE) ===
export const TraceDetailInput = z.object({
  trace_id: z.string().min(1).describe("Trace ID to look up"),
});
export type TraceDetailParams = z.infer<typeof TraceDetailInput>;

// === 3. apm_service_list (FREE) ===
export const ApmServiceListInput = z.object({
  environment: environmentField,
});
export type ApmServiceListParams = z.infer<typeof ApmServiceListInput>;

// === 4. span_analysis (PRO) ===
export const SpanAnalysisInput = z.object({
  service: serviceField,
  timeframe: timeframeField,
  environment: environmentField,
  detail: detailField,
});
export type SpanAnalysisParams = z.infer<typeof SpanAnalysisInput>;

// === 5. service_operations (PRO) ===
export const ServiceOperationsInput = z.object({
  service: serviceField,
  timeframe: timeframeField,
  environment: environmentField,
  detail: detailField,
});
export type ServiceOperationsParams = z.infer<typeof ServiceOperationsInput>;

// === 6. trace_errors (PRO) ===
export const TraceErrorsInput = z.object({
  service: serviceField,
  resource: z.string().optional().describe("Resource/endpoint name filter"),
  timeframe: timeframeField,
  environment: environmentField,
  detail: detailField,
});
export type TraceErrorsParams = z.infer<typeof TraceErrorsInput>;

// === 7. latency_breakdown (PRO) ===
export const LatencyBreakdownInput = z.object({
  service: serviceField,
  resource: z.string().optional().describe("Resource/endpoint name filter"),
  timeframe: timeframeField,
  environment: environmentField,
  detail: detailField,
});
export type LatencyBreakdownParams = z.infer<typeof LatencyBreakdownInput>;

// === 8. trace_comparison (PRO) ===
export const TraceComparisonInput = z.object({
  trace_id_a: z.string().min(1).describe("First trace ID"),
  trace_id_b: z.string().min(1).describe("Second trace ID"),
});
export type TraceComparisonParams = z.infer<typeof TraceComparisonInput>;

// === 9. p99_deep_dive (PRO) ===
export const P99DeepDiveInput = z.object({
  service: serviceField,
  resource: z.string().optional().describe("Resource/endpoint name filter"),
  timeframe: timeframeField,
  environment: environmentField,
  detail: detailField,
});
export type P99DeepDiveParams = z.infer<typeof P99DeepDiveInput>;

// === 10. trace_outliers (PRO) ===
export const TraceOutliersInput = z.object({
  service: serviceField,
  threshold_sigma: z.number().min(2).max(5).default(3).describe("Standard deviation threshold (2-5)"),
  timeframe: timeframeField,
  environment: environmentField,
  detail: detailField,
});
export type TraceOutliersParams = z.infer<typeof TraceOutliersInput>;

// === 11. slow_db_queries (PRO) ===
export const SlowDbQueriesInput = z.object({
  service: serviceField,
  min_duration_ms: z.number().optional().describe("Minimum query duration in ms"),
  timeframe: timeframeField,
  environment: environmentField,
  detail: detailField,
});
export type SlowDbQueriesParams = z.infer<typeof SlowDbQueriesInput>;

// === 12. external_calls (PRO) ===
export const ExternalCallsInput = z.object({
  service: serviceField,
  timeframe: timeframeField,
  environment: environmentField,
  detail: detailField,
});
export type ExternalCallsParams = z.infer<typeof ExternalCallsInput>;

// === 13. service_entry_spans (PRO) ===
export const ServiceEntrySpansInput = z.object({
  service: serviceField,
  timeframe: timeframeField,
  environment: environmentField,
  detail: detailField,
});
export type ServiceEntrySpansParams = z.infer<typeof ServiceEntrySpansInput>;

// === 14. trace_map (PRO) ===
export const TraceMapInput = z.object({
  trace_id: z.string().min(1).describe("Trace ID to map"),
});
export type TraceMapParams = z.infer<typeof TraceMapInput>;

// === 15. error_tracking_issues (PRO) ===
export const ErrorTrackingIssuesInput = z.object({
  service: serviceField,
  status: z.enum(["open", "resolved"]).optional().describe("Filter by issue status"),
  timeframe: timeframeField,
  environment: environmentField,
  detail: detailField,
});
export type ErrorTrackingIssuesParams = z.infer<typeof ErrorTrackingIssuesInput>;

// === 16. span_metrics (PRO) ===
export const SpanMetricsInput = z.object({
  detail: detailField,
});
export type SpanMetricsParams = z.infer<typeof SpanMetricsInput>;

// === 17. apm_retention_filters (PRO) ===
export const ApmRetentionFiltersInput = z.object({
  detail: detailField,
});
export type ApmRetentionFiltersParams = z.infer<typeof ApmRetentionFiltersInput>;

// === Schema map (exported for tests) ===
export const TOOL_SCHEMAS = {
  trace_search: TraceSearchInput,
  trace_detail: TraceDetailInput,
  apm_service_list: ApmServiceListInput,
  span_analysis: SpanAnalysisInput,
  service_operations: ServiceOperationsInput,
  trace_errors: TraceErrorsInput,
  latency_breakdown: LatencyBreakdownInput,
  trace_comparison: TraceComparisonInput,
  p99_deep_dive: P99DeepDiveInput,
  trace_outliers: TraceOutliersInput,
  slow_db_queries: SlowDbQueriesInput,
  external_calls: ExternalCallsInput,
  service_entry_spans: ServiceEntrySpansInput,
  trace_map: TraceMapInput,
  error_tracking_issues: ErrorTrackingIssuesInput,
  span_metrics: SpanMetricsInput,
  apm_retention_filters: ApmRetentionFiltersInput,
} as const;

export type ToolName = keyof typeof TOOL_SCHEMAS;

export const tools: ToolModule<unknown, DatadogClient>[] = [
  {
    name: "trace_search",
    description: `Search distributed traces across your Datadog APM instrumented services. Filters by service name, resource/endpoint, status (ok/error), minimum duration, environment, and timeframe. Returns matching traces as CSV with trace_id, service, resource, status, duration_ms, and timestamp columns. Use this tool first to find traces, then use trace_detail or trace_map for deeper analysis. FREE tier — no subscription required. Supports pagination via the limit parameter (1-50, default 10). Timeframes: 5m, 15m, 1h, 6h, 24h.`,
    schema: TraceSearchInput,
    handler: traceSearchHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "trace_detail",
    description: `Retrieve the full span tree for a specific distributed trace by its trace_id. Returns a YAML hierarchy showing every span in the trace: service, resource, duration, status, and metadata. Use this after trace_search to understand the full request flow across services. Shows parent-child relationships between spans, helping you identify which service or operation contributed most to latency. FREE tier — no subscription required. Requires a valid trace_id from a previous trace_search result or Datadog APM UI.`,
    schema: TraceDetailInput,
    handler: traceDetailHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "apm_service_list",
    description: `List all APM-instrumented services in a Datadog environment. Returns CSV with service name, type (web/db/cache/custom), language (go/python/java/etc), and framework columns. Use this to discover available services before running trace_search or other APM tools. Filters by environment (production/staging/development, default: production). FREE tier — no subscription required. The service names returned here are valid inputs for the 'service' parameter in all other APM tools.`,
    schema: ApmServiceListInput,
    handler: apmServiceListHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "span_analysis",
    description: `Analyze span type distribution for a service. Aggregates spans by type (web, db, cache, http, custom) and computes count, average duration, and percentage of total. Returns CSV with span_type, count, avg_duration_ms, pct_of_total columns. Useful for understanding where a service spends its time: database queries, HTTP calls, cache lookups, or internal processing. PRO tier required. Supports concise/detailed output modes and configurable timeframes.`,
    schema: SpanAnalysisInput,
    premium: true,
    handler: spanAnalysisHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "service_operations",
    description: `List all operations (resources/endpoints) for a service with performance metrics. Aggregates by resource_name and computes request count, p99 latency, throughput (rpm), and error rate. Returns CSV with resource, requests, p99_ms, throughput_rpm, error_rate_pct columns sorted by request volume. Use this to identify the busiest and slowest endpoints in a service. PRO tier required. Supports concise/detailed output modes and configurable timeframes (5m to 24h).`,
    schema: ServiceOperationsInput,
    premium: true,
    handler: serviceOperationsHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "trace_errors",
    description: `Search for error traces in a service, optionally filtered by resource/endpoint. Returns CSV with trace_id, resource, error_type, error_message, timestamp, and duration_ms columns. Groups errors by type to show the most frequent error patterns. Use this to investigate error spikes or recurring failures in a specific service. PRO tier required. Combine with trace_detail to see the full span tree of an error trace and identify the failing component.`,
    schema: TraceErrorsInput,
    premium: true,
    handler: traceErrorsHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "latency_breakdown",
    description: `Break down where latency is spent in a service by span type. Aggregates span durations by type (db, http, cache, custom) and computes total time, average, count, and percentage contribution. Returns YAML with per-type breakdown. Use this to understand whether latency is dominated by database queries, external HTTP calls, or internal processing. PRO tier required. Optionally filter by resource/endpoint to focus on a specific operation.`,
    schema: LatencyBreakdownInput,
    premium: true,
    handler: latencyBreakdownHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "trace_comparison",
    description: `Compare two traces side-by-side to understand performance differences. Fetches full span trees for both trace_id_a and trace_id_b and computes deltas: duration difference, span count difference, and services unique to each trace. Returns YAML with trace_a summary, trace_b summary, and delta section. Use this to compare a slow trace against a fast baseline to identify what changed. PRO tier required. Both trace IDs must be valid.`,
    schema: TraceComparisonInput,
    premium: true,
    handler: traceComparisonHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "p99_deep_dive",
    description: `Deep dive into p99 latency contributors for a service. Aggregates spans by resource and computes p99 and p50 latencies, the p99/p50 ratio (spike indicator), and each resource's contribution to overall p99. Returns CSV with resource, p99_ms, p50_ms, p99_p50_ratio, contribution_pct columns. High p99/p50 ratios indicate intermittent slowness. PRO tier required. Optionally filter by resource/endpoint for focused analysis.`,
    schema: P99DeepDiveInput,
    premium: true,
    handler: p99DeepDiveHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "trace_outliers",
    description: `Detect statistical outlier traces for a service. Computes mean and standard deviation of trace durations, then finds traces exceeding the configured sigma threshold (2-5, default 3). Returns CSV with trace_id, resource, duration_ms, sigma_deviation, timestamp columns. Use this to find abnormally slow requests that may indicate infrastructure issues or edge-case code paths. PRO tier required. Adjustable threshold for sensitivity control.`,
    schema: TraceOutliersInput,
    premium: true,
    handler: traceOutliersHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "slow_db_queries",
    description: `Find slow database queries within a service's traces. Searches for spans of type 'sql' with durations exceeding the optional min_duration_ms threshold. Returns CSV with trace_id, db_type, query_summary, duration_ms, timestamp columns. Use this to identify N+1 queries, missing indexes, or expensive JOINs. PRO tier required. The query_summary is truncated and sanitized — full queries are available in Datadog APM. Combine with trace_detail for full context.`,
    schema: SlowDbQueriesInput,
    premium: true,
    handler: slowDbQueriesHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "external_calls",
    description: `Analyze external HTTP calls made by a service. Aggregates outbound HTTP spans by destination host and computes request count, average latency, and error rate. Returns CSV with host, requests, avg_latency_ms, error_rate_pct columns sorted by request volume. Use this to identify slow or unreliable third-party dependencies. PRO tier required. Helps answer "which external service is slowing us down?" during incident triage.`,
    schema: ExternalCallsInput,
    premium: true,
    handler: externalCallsHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "service_entry_spans",
    description: `List entry-point operations for a service with performance metrics. Filters for top-level spans (entry points) and aggregates by resource name, computing request count, average duration, and error rate. Returns CSV with resource, requests, avg_duration_ms, error_rate_pct columns. Use this to understand how traffic enters a service and which entry points have the highest error rates or latency. PRO tier required. Supports configurable timeframes.`,
    schema: ServiceEntrySpansInput,
    premium: true,
    handler: serviceEntrySpansHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "trace_map",
    description: `Visualize the service dependency graph for a specific trace. Fetches all spans in a trace and builds a directed graph showing which services call which, with call counts and durations. Returns YAML with nodes (service, resource, duration) and edges (from, to, call_count). Shows the critical path through the trace. Use this for architecture visualization and to understand request flow. PRO tier required. Requires a valid trace_id.`,
    schema: TraceMapInput,
    premium: true,
    handler: traceMapHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "error_tracking_issues",
    description: `List error tracking issues for a service, grouped by error type and message. Searches error spans and groups by error.message to show unique error types with occurrence count, first/last seen timestamps, and affected services. Returns CSV with error_type, message, count, first_seen, last_seen, services_affected columns. Optionally filter by status (open/resolved). PRO tier required. Use this for error triage and prioritization.`,
    schema: ErrorTrackingIssuesInput,
    premium: true,
    handler: errorTrackingIssuesHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "span_metrics",
    description: `List all span-based custom metrics configured in Datadog APM. Returns CSV with metric_id, filter query, group_by tags, and compute type (count/distribution/etc). Use this to audit your APM metric generation rules and understand what custom metrics are being extracted from traces. PRO tier required. No service parameter needed — returns org-wide configuration. Useful for cost optimization and metric governance.`,
    schema: SpanMetricsInput,
    premium: true,
    handler: spanMetricsHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "apm_retention_filters",
    description: `List all APM retention filters configured in your Datadog organization. Returns CSV with filter name, filter query, retention rate percentage, and enabled status. Use this to understand your trace retention strategy and identify potential cost savings. PRO tier required. Shows which traces are being kept and at what sampling rate. Useful for capacity planning and compliance auditing of trace data retention policies.`,
    schema: ApmRetentionFiltersInput,
    premium: true,
    handler: apmRetentionFiltersHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
];

export const toolByName: Record<string, ToolModule<unknown, DatadogClient>> = Object.fromEntries(
  tools.map((t) => [t.name, t]),
);
