// Tool manifest — maps tool names to handlers and schemas for the kernel.

import type { ToolModule } from "@hugr/kernel/tool";
import type { DatadogClient } from "./adapter/client.js";
import { TOOL_DESCRIPTIONS } from "./tools/descriptions.js";
import { TOOL_SCHEMAS } from "./schemas/index.js";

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

interface Entry {
  name: keyof typeof TOOL_SCHEMAS;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  handler: any;
}

const entries: Entry[] = [
  { name: "log_analytics",           handler: logAnalyticsHandler },
  { name: "log_anomalies",           handler: logAnomaliesHandler },
  { name: "log_archive_roles",       handler: logArchiveRolesHandler },
  { name: "log_archives",            handler: logArchivesHandler },
  { name: "log_custom_destinations", handler: logCustomDestinationsHandler },
  { name: "log_errors",              handler: logErrorsHandler },
  { name: "log_facets",              handler: logFacetsHandler },
  { name: "log_indexes",             handler: logIndexesHandler },
  { name: "log_metrics",             handler: logMetricsHandler },
  { name: "log_patterns",            handler: logPatternsHandler },
  { name: "log_pipelines",           handler: logPipelinesHandler },
  { name: "log_restriction_queries", handler: logRestrictionQueriesHandler },
  { name: "log_restriction_roles",   handler: logRestrictionRolesHandler },
  { name: "log_search",              handler: logSearchHandler },
  { name: "log_tail",                handler: logTailHandler },
  { name: "log_to_trace",            handler: logToTraceHandler },
  { name: "log_user_restrictions",   handler: logUserRestrictionsHandler },
  { name: "log_volume",              handler: logVolumeHandler },
];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const tools: ToolModule<unknown, DatadogClient>[] = entries.map((e) => ({
  name: e.name,
  description: TOOL_DESCRIPTIONS[e.name] ?? e.name,
  schema: TOOL_SCHEMAS[e.name] as any,
  handler: e.handler as ToolModule<unknown, DatadogClient>["handler"],
}));

export const toolByName: Record<string, ToolModule<unknown, DatadogClient>> = Object.fromEntries(
  tools.map((t) => [t.name, t]),
);
