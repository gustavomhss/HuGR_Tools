// APM tool schemas — 17 Zod schemas for all APM tools
// Per PHASE2_SPEC section 4.1

import { z } from "zod";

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

// === Tool registry ===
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
