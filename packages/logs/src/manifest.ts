// Tool manifest — maps tool names to handlers and schemas for the kernel.

import { z } from "zod";
import type { ToolModule } from "@hugr/kernel/tool";
import type { DatadogClient } from "./adapter/client.js";

// Handler imports (alphabetical)
import { logAnalyticsHandler } from "./tools/logAnalytics.js";
import { logAnomaliesHandler } from "./tools/logAnomalies.js";
import { logArchiveRolesHandler } from "./tools/logArchiveRoles.js";
import { logArchivesHandler } from "./tools/logArchives.js";
import { logCustomDestinationsHandler } from "./tools/logCustomDestinations.js";
import { logErrorsHandler } from "./tools/logErrors.js";
import { logFacetsHandler } from "./tools/logFacets.js";
import { logIndexesHandler } from "./tools/logIndexes.js";
import { logMetricsHandler } from "./tools/logMetrics.js";
import { logPatternsHandler } from "./tools/logPatterns.js";
import { logPipelinesHandler } from "./tools/logPipelines.js";
import { logRestrictionQueriesHandler } from "./tools/logRestrictionQueries.js";
import { logRestrictionRolesHandler } from "./tools/logRestrictionRoles.js";
import { logSearchHandler } from "./tools/logSearch.js";
import { logTailHandler } from "./tools/logTail.js";
import { logToTraceHandler } from "./tools/logToTrace.js";
import { logUserRestrictionsHandler } from "./tools/logUserRestrictions.js";
import { logVolumeHandler } from "./tools/logVolume.js";

// Common fields
const environmentField = z.enum(["production", "staging", "development"]).default("production");
const timeframeField = z.enum(["5m", "15m", "1h", "6h", "24h", "7d"]).default("1h");
const detailField = z.enum(["concise", "detailed"]).default("concise");
const serviceField = z.string().min(1);

// --- FREE TOOLS ---

export const LogSearchInput = z.object({
  query: z.string().min(1),
  service: z.string().optional(),
  source: z.string().optional(),
  status: z.enum(["info", "warn", "error", "critical"]).optional(),
  environment: environmentField,
  timeframe: timeframeField,
  limit: z.number().int().min(1).max(50).default(10),
  detail: detailField,
});

export const LogTailInput = z.object({
  service: serviceField,
  source: z.string().optional(),
  environment: environmentField,
  limit: z.number().int().min(1).max(50).default(20),
  detail: detailField,
});

export const LogErrorsInput = z.object({
  service: serviceField,
  environment: environmentField,
  timeframe: timeframeField,
  detail: detailField,
});

// --- PRO TOOLS ---

export const LogPatternsInput = z.object({
  service: serviceField,
  environment: environmentField,
  timeframe: timeframeField,
  detail: detailField,
});

export const LogAnomaliesInput = z.object({
  service: serviceField,
  environment: environmentField,
  timeframe: timeframeField,
  detail: detailField,
});

export const LogAnalyticsInput = z.object({
  query: z.string().min(1),
  group_by: z.string().min(1),
  compute: z.enum(["count", "avg", "sum", "min", "max"]),
  metric: z.string().optional(),
  environment: environmentField,
  timeframe: timeframeField,
  detail: detailField,
});

export const LogFacetsInput = z.object({
  service: serviceField,
  query: z.string().optional(),
  environment: environmentField,
  timeframe: timeframeField,
  detail: detailField,
});

export const LogVolumeInput = z.object({
  service: z.string().optional(),
  environment: environmentField,
  timeframe: timeframeField,
  detail: detailField,
});

export const LogToTraceInput = z.object({
  service: serviceField,
  trace_id: z.string().optional(),
  environment: environmentField,
  timeframe: timeframeField,
  detail: detailField,
});

export const LogIndexesInput = z.object({
  detail: detailField,
});

export const LogPipelinesInput = z.object({
  detail: detailField,
});

export const LogArchivesInput = z.object({
  detail: detailField,
});

export const LogArchiveRolesInput = z.object({
  archive_id: z.string().min(1),
  detail: detailField,
});

export const LogMetricsInput = z.object({
  detail: detailField,
});

export const LogCustomDestinationsInput = z.object({
  detail: detailField,
});

export const LogRestrictionQueriesInput = z.object({
  detail: detailField,
});

export const LogRestrictionRolesInput = z.object({
  restriction_query_id: z.string().min(1),
  detail: detailField,
});

export const LogUserRestrictionsInput = z.object({
  user_id: z.string().min(1),
  detail: detailField,
});

// --- Schema map (exported for tests) ---

export const TOOL_SCHEMAS = {
  log_search: LogSearchInput,
  log_tail: LogTailInput,
  log_errors: LogErrorsInput,
  log_patterns: LogPatternsInput,
  log_anomalies: LogAnomaliesInput,
  log_analytics: LogAnalyticsInput,
  log_facets: LogFacetsInput,
  log_volume: LogVolumeInput,
  log_to_trace: LogToTraceInput,
  log_indexes: LogIndexesInput,
  log_pipelines: LogPipelinesInput,
  log_archives: LogArchivesInput,
  log_archive_roles: LogArchiveRolesInput,
  log_metrics: LogMetricsInput,
  log_custom_destinations: LogCustomDestinationsInput,
  log_restriction_queries: LogRestrictionQueriesInput,
  log_restriction_roles: LogRestrictionRolesInput,
  log_user_restrictions: LogUserRestrictionsInput,
} as const;

export type ToolName = keyof typeof TOOL_SCHEMAS;

// Inferred param types
export type LogSearchParams = z.infer<typeof LogSearchInput>;
export type LogTailParams = z.infer<typeof LogTailInput>;
export type LogErrorsParams = z.infer<typeof LogErrorsInput>;
export type LogPatternsParams = z.infer<typeof LogPatternsInput>;
export type LogAnomaliesParams = z.infer<typeof LogAnomaliesInput>;
export type LogAnalyticsParams = z.infer<typeof LogAnalyticsInput>;
export type LogFacetsParams = z.infer<typeof LogFacetsInput>;
export type LogVolumeParams = z.infer<typeof LogVolumeInput>;
export type LogToTraceParams = z.infer<typeof LogToTraceInput>;
export type LogIndexesParams = z.infer<typeof LogIndexesInput>;
export type LogPipelinesParams = z.infer<typeof LogPipelinesInput>;
export type LogArchivesParams = z.infer<typeof LogArchivesInput>;
export type LogArchiveRolesParams = z.infer<typeof LogArchiveRolesInput>;
export type LogMetricsParams = z.infer<typeof LogMetricsInput>;
export type LogCustomDestinationsParams = z.infer<typeof LogCustomDestinationsInput>;
export type LogRestrictionQueriesParams = z.infer<typeof LogRestrictionQueriesInput>;
export type LogRestrictionRolesParams = z.infer<typeof LogRestrictionRolesInput>;
export type LogUserRestrictionsParams = z.infer<typeof LogUserRestrictionsInput>;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const tools: ToolModule<unknown, DatadogClient>[] = [
  {
    name: "log_analytics",
    description: `Run custom aggregation queries on Datadog logs. Accepts a query string, group_by field, and compute function (count/avg/sum/min/max) with an optional metric field. Returns CSV with dynamic columns: the group_by field name and a compute_value column named after the aggregation type (e.g., count_value, avg_value). Enables flexible log analysis beyond predefined tools — for example, counting errors grouped by endpoint, or computing average response times from structured log fields. PRO tier required. Supports environment selection, timeframes from 5m to 7d, and concise/detailed output.`,
    schema: LogAnalyticsInput,
    premium: true,
    handler: logAnalyticsHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "log_anomalies",
    description: `Detect anomalous log patterns by comparing current log activity against a historical baseline for a service. Returns CSV with pattern, current_count, baseline_count, change_pct, and status columns. Compares the current timeframe window against the immediately preceding window of equal duration. Classifies each pattern as spike (>50% increase), drop (>50% decrease), stable, or new. Use this tool to detect unusual behavior such as error spikes or new log patterns that may indicate a deployment issue. PRO tier required. Supports environment selection and configurable timeframes.`,
    schema: LogAnomaliesInput,
    premium: true,
    handler: logAnomaliesHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "log_archive_roles",
    description: `List all roles that have read access to a specific log archive, identified by archive_id. Returns CSV with role_id and role_name columns. Archives may contain sensitive log data, so auditing role-based access is critical for security compliance. Use this tool to verify that only authorized roles can rehydrate and read archived logs. Requires a valid archive_id which can be obtained from the log_archives tool. PRO tier required. Supports concise/detailed output modes. Essential for access control auditing and compliance reporting on log archive permissions and data governance.`,
    schema: LogArchiveRolesInput,
    premium: true,
    handler: logArchiveRolesHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "log_archives",
    description: `List all log archive destinations configured in your Datadog organization with their processing order. Returns CSV with name, destination_type, filter_query, rehydration_tags, and state columns. Archives store logs in cloud storage (S3, GCS, Azure Blob) for long-term retention and compliance beyond index retention periods. Reports destination types and archive states. Use this tool to verify that archives are properly configured, check archive queries that control which logs are archived, and audit destination types for security review. PRO tier required. Returns org-wide configuration.`,
    schema: LogArchivesInput,
    premium: true,
    handler: logArchivesHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "log_custom_destinations",
    description: `List all custom log forwarding destinations configured in your Datadog organization. Returns CSV with name, type, filter_query, and enabled columns. Custom destinations forward matching logs to external systems such as Splunk, Elasticsearch, or custom HTTP endpoints. Reports the destination type and whether forwarding is currently enabled. Use this tool to audit your log forwarding configuration, verify destination availability, and review filter queries that control which logs are forwarded. PRO tier required. Returns org-wide configuration for log forwarding rules and destinations.`,
    schema: LogCustomDestinationsInput,
    premium: true,
    handler: logCustomDestinationsHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "log_errors",
    description: `Find error and critical-level logs for a specific service within a configurable timeframe. Returns CSV with timestamp, source, message, and error_kind columns. Filters exclusively for error and critical status levels, surfacing the most important failures. Extracts the error kind from structured error attributes when available. Supports environment selection (production/staging/development) and timeframes from 5m to 7d. FREE tier — no subscription required. Use this tool during incident triage to quickly identify error patterns, exceptions, and critical failures in a service's log output.`,
    schema: LogErrorsInput,
    handler: logErrorsHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "log_facets",
    description: `Discover available log facets and their top values for a service. Returns CSV with facet, top_values, and cardinality columns. Queries 10 common facets (@http.method, @http.status_code, @http.url, @http.url_details.path, host, source, status, @duration, @network.client.ip, service) in parallel. Reports the top 5 values for each facet and the number of distinct values (cardinality). Useful for understanding the structure of your log data before building queries with log_search or log_analytics. Optionally filter by a query string to scope facet discovery. PRO tier required. Supports environment selection and configurable timeframes.`,
    schema: LogFacetsInput,
    premium: true,
    handler: logFacetsHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "log_indexes",
    description: `List all configured log indexes in your Datadog organization with their retention policies, filter queries, and processing order. Returns CSV with name, filter_query, retention_days, daily_limit, daily_usage, is_rate_limited, and order columns. Log indexes control which logs are stored and for how long, directly affecting query availability and cost. Merges data from both the index order and index list APIs. Use this tool to audit your indexing strategy, verify retention compliance, and identify indexes approaching their daily limits. PRO tier required. Returns org-wide configuration data.`,
    schema: LogIndexesInput,
    premium: true,
    handler: logIndexesHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "log_metrics",
    description: `List all log-based metrics configured in your Datadog organization. Returns CSV with metric_id, filter_query, group_by, and compute_type columns. Log-based metrics generate custom metrics from log data, enabling dashboards and monitors without querying raw logs. The group_by column shows the field paths used for metric dimensions. Use this tool to audit which metrics are being generated from logs, understand their filter queries and grouping dimensions, and identify opportunities for optimization or consolidation. PRO tier required. Returns org-wide metric configuration data.`,
    schema: LogMetricsInput,
    premium: true,
    handler: logMetricsHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "log_patterns",
    description: `Aggregate logs by message pattern to identify recurring log structures in a service. Returns CSV with pattern, count, pct_of_total, and sample_message columns; sample_message shows the normalized pattern, not a raw log line. Groups similar log messages together using Datadog's message pattern recognition, replacing variable parts with placeholders. Computes each pattern's percentage of total log volume. Useful for understanding the distribution of log types and identifying noisy patterns that may warrant suppression or indexing changes. PRO tier required. Supports environment selection, configurable timeframes, and concise/detailed output modes.`,
    schema: LogPatternsInput,
    premium: true,
    handler: logPatternsHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "log_pipelines",
    description: `List configured log processing pipelines in your Datadog organization with their execution order. Returns CSV with name, filter_query, processors_count, is_enabled, and order columns. Merges data from the pipeline order API and pipeline list API to provide a unified view. Pipelines define how raw logs are parsed, enriched, and transformed before indexing. Shows which pipelines are enabled or disabled and reports the number of processors in each pipeline. Hints include total pipeline count and an enabled/disabled breakdown. Use this tool to audit your log processing configuration, identify disabled pipelines, and understand the transformation chain applied to incoming logs. PRO tier required. Returns org-wide pipeline configuration.`,
    schema: LogPipelinesInput,
    premium: true,
    handler: logPipelinesHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "log_restriction_queries",
    description: `List all log restriction queries configured in your Datadog organization. Returns CSV with id, restriction_query, and created_at columns. Restriction queries define data access boundaries — they limit which logs specific roles can view based on query filters. Use this tool to audit your data access policies, verify that sensitive log data is properly restricted, and understand the restriction landscape before assigning roles. PRO tier required. Supports concise/detailed output modes. Essential for RBAC auditing and data governance compliance in organizations with strict access controls.`,
    schema: LogRestrictionQueriesInput,
    premium: true,
    handler: logRestrictionQueriesHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "log_restriction_roles",
    description: `List all Datadog roles assigned to a specific log restriction query, identified by the restriction_query_id parameter. Returns CSV with role_id and role_name columns. Restriction queries define data access boundaries that limit which logs certain roles can view. This tool shows which roles are bound by a given restriction, meaning those roles can only see logs matching the restriction query filter. The restriction_query_id can be obtained from the log_restriction_queries tool. Use this tool to audit role-to-restriction mappings, verify that access controls are correctly applied, and ensure compliance with data governance policies. PRO tier required. Supports concise/detailed output modes.`,
    schema: LogRestrictionRolesInput,
    premium: true,
    handler: logRestrictionRolesHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "log_search",
    description: `Search Datadog logs using flexible filters including query string, service name, source, and status level (info/warn/error/critical). Returns matching log entries as CSV with timestamp, service, source, status, and message columns. Supports environment selection (production/staging/development), configurable timeframes (5m to 7d), and pagination via the limit parameter (1-50, default 10). Use this tool as the primary entry point for investigating log data. FREE tier — no subscription required. Supports concise/detailed output modes for controlling result volume.`,
    schema: LogSearchInput,
    handler: logSearchHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "log_tail",
    description: `Stream the most recent logs for a specific service, covering the last 5 minutes of log activity. Returns CSV with timestamp, source, status, and message columns sorted by most recent first. Designed for real-time monitoring and quick checks on service health. Optionally filter by source to narrow results to a specific log origin. Supports environment selection and configurable result limit (1-50, default 20). FREE tier — no subscription required. Use this tool when you need to see what a service is logging right now without specifying a search query or timeframe.`,
    schema: LogTailInput,
    handler: logTailHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "log_to_trace",
    description: `Correlate logs with distributed traces for a service, linking log entries to their associated APM trace IDs and span IDs. Returns CSV with timestamp, trace_id, span_id, message, and status columns. Filters for logs that have trace correlation data. Optionally filter by a specific trace_id to find all logs associated with a single request. Bridges the gap between Datadog Logs and APM, enabling full observability from log line to trace span. PRO tier required. Use this tool during incident investigation to follow a request from its log output to its distributed trace.`,
    schema: LogToTraceInput,
    premium: true,
    handler: logToTraceHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "log_user_restrictions",
    description: `List all log restriction queries that apply to a specific user, identified by user_id. Returns CSV with restriction_query_id and restriction_query columns. Shows the effective data access boundaries for an individual user, listing the restriction queries that limit which logs the user can view. Use this tool to audit what log data a specific user can access, troubleshoot access issues where users report missing logs, and verify compliance with data governance policies. Requires a valid user_id. PRO tier required. Supports concise/detailed output modes for controlling result volume.`,
    schema: LogUserRestrictionsInput,
    premium: true,
    handler: logUserRestrictionsHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "log_volume",
    description: `Analyze log volume breakdown by service, source, and status level. Returns CSV with service, source, status, count, and pct_of_total columns. Provides a high-level view of log ingestion patterns across your Datadog organization using multi-facet aggregation. Optionally filter by service name to scope the analysis. Computes each combination's percentage of total log volume. Use this tool for capacity planning, cost optimization, and identifying services that generate disproportionate log volume. PRO tier required. Supports environment selection, timeframes from 5m to 7d, and concise/detailed output modes.`,
    schema: LogVolumeInput,
    premium: true,
    handler: logVolumeHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
];

export const toolByName: Record<string, ToolModule<unknown, DatadogClient>> = Object.fromEntries(
  tools.map((t) => [t.name, t]),
);
