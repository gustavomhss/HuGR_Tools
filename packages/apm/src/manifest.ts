import type { ToolModule } from "@hugr/kernel/tool";
import type { DatadogClient } from "./adapter/client.js";
import { TOOL_DESCRIPTIONS } from "./tools/descriptions.js";
import * as schemas from "./schemas/index.js";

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

// Each entry: <tool_name>: { handler, schemaName }
// schema and description are looked up from the central registries.

interface Entry { name: string; handler: any; schemaKey: string; }

const entries: Entry[] = [
  { name: "trace_search",          handler: traceSearchHandler,         schemaKey: "TraceSearchInput" },
  { name: "trace_detail",          handler: traceDetailHandler,         schemaKey: "TraceDetailInput" },
  { name: "apm_service_list",      handler: apmServiceListHandler,      schemaKey: "ApmServiceListInput" },
  { name: "span_analysis",         handler: spanAnalysisHandler,        schemaKey: "SpanAnalysisInput" },
  { name: "service_operations",    handler: serviceOperationsHandler,   schemaKey: "ServiceOperationsInput" },
  { name: "trace_errors",          handler: traceErrorsHandler,         schemaKey: "TraceErrorsInput" },
  { name: "latency_breakdown",     handler: latencyBreakdownHandler,    schemaKey: "LatencyBreakdownInput" },
  { name: "trace_comparison",      handler: traceComparisonHandler,     schemaKey: "TraceComparisonInput" },
  { name: "p99_deep_dive",         handler: p99DeepDiveHandler,         schemaKey: "P99DeepDiveInput" },
  { name: "trace_outliers",        handler: traceOutliersHandler,       schemaKey: "TraceOutliersInput" },
  { name: "slow_db_queries",       handler: slowDbQueriesHandler,       schemaKey: "SlowDbQueriesInput" },
  { name: "external_calls",        handler: externalCallsHandler,       schemaKey: "ExternalCallsInput" },
  { name: "service_entry_spans",   handler: serviceEntrySpansHandler,   schemaKey: "ServiceEntrySpansInput" },
  { name: "trace_map",             handler: traceMapHandler,            schemaKey: "TraceMapInput" },
  { name: "error_tracking_issues", handler: errorTrackingIssuesHandler, schemaKey: "ErrorTrackingIssuesInput" },
  { name: "span_metrics",          handler: spanMetricsHandler,         schemaKey: "SpanMetricsInput" },
  { name: "apm_retention_filters", handler: apmRetentionFiltersHandler, schemaKey: "ApmRetentionFiltersInput" },
];

const schemaRegistry = schemas as Record<string, unknown>;

export const tools: ToolModule<unknown, DatadogClient>[] = entries.map((e) => ({
  name: e.name,
  description: TOOL_DESCRIPTIONS[e.name as keyof typeof TOOL_DESCRIPTIONS] ?? e.name,
  schema: schemaRegistry[e.schemaKey] as any,
  handler: e.handler as ToolModule<unknown, DatadogClient>["handler"],
}));

export const toolByName: Record<string, ToolModule<unknown, DatadogClient>> = Object.fromEntries(
  tools.map((t) => [t.name, t]),
);
