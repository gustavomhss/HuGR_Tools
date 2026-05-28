// Logs Server — 18 Zod schemas
// All input validation for log tools

import { z } from "zod";

// Common fields
const environmentField = z.enum(["production", "staging", "development"]).default("production");
const timeframeField = z.enum(["5m", "15m", "1h", "6h", "24h", "7d"]).default("1h");
const detailField = z.enum(["concise", "detailed"]).default("concise");
const serviceField = z.string().min(1);

// --- FREE TOOLS ---

const LogSearchInput = z.object({
  query: z.string().min(1),
  service: z.string().optional(),
  source: z.string().optional(),
  status: z.enum(["info", "warn", "error", "critical"]).optional(),
  environment: environmentField,
  timeframe: timeframeField,
  limit: z.number().int().min(1).max(50).default(10),
  detail: detailField,
});

const LogTailInput = z.object({
  service: serviceField,
  source: z.string().optional(),
  environment: environmentField,
  limit: z.number().int().min(1).max(50).default(20),
  detail: detailField,
});

const LogErrorsInput = z.object({
  service: serviceField,
  environment: environmentField,
  timeframe: timeframeField,
  detail: detailField,
});

// --- PRO TOOLS ---

const LogPatternsInput = z.object({
  service: serviceField,
  environment: environmentField,
  timeframe: timeframeField,
  detail: detailField,
});

const LogAnomaliesInput = z.object({
  service: serviceField,
  environment: environmentField,
  timeframe: timeframeField,
  detail: detailField,
});

const LogAnalyticsInput = z.object({
  query: z.string().min(1),
  group_by: z.string().min(1),
  compute: z.enum(["count", "avg", "sum", "min", "max"]),
  metric: z.string().optional(),
  environment: environmentField,
  timeframe: timeframeField,
  detail: detailField,
});

const LogFacetsInput = z.object({
  service: serviceField,
  query: z.string().optional(),
  environment: environmentField,
  timeframe: timeframeField,
  detail: detailField,
});

const LogVolumeInput = z.object({
  service: z.string().optional(),
  environment: environmentField,
  timeframe: timeframeField,
  detail: detailField,
});

const LogToTraceInput = z.object({
  service: serviceField,
  trace_id: z.string().optional(),
  environment: environmentField,
  timeframe: timeframeField,
  detail: detailField,
});

const LogIndexesInput = z.object({
  detail: detailField,
});

const LogPipelinesInput = z.object({
  detail: detailField,
});

const LogArchivesInput = z.object({
  detail: detailField,
});

const LogArchiveRolesInput = z.object({
  archive_id: z.string().min(1),
  detail: detailField,
});

const LogMetricsInput = z.object({
  detail: detailField,
});

const LogCustomDestinationsInput = z.object({
  detail: detailField,
});

const LogRestrictionQueriesInput = z.object({
  detail: detailField,
});

const LogRestrictionRolesInput = z.object({
  restriction_query_id: z.string().min(1),
  detail: detailField,
});

const LogUserRestrictionsInput = z.object({
  user_id: z.string().min(1),
  detail: detailField,
});

// --- Schema Registry ---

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
