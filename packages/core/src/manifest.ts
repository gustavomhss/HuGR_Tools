import type { ToolModule } from "@hugr/kernel/tool";
import type { DatadogClient } from "./adapter/client.js";
import { TOOL_DESCRIPTIONS } from "./tools/descriptions.js";
import * as schemas from "./schemas/index.js";

// import all 15 handlers (alphabetical)
import { comparePeriodsHandler } from "./tools/comparePeriods.js";
import { costAnalysisHandler } from "./tools/costAnalysis.js";
import { dependencyMapHandler } from "./tools/dependencyMap.js";
import { deployImpactHandler } from "./tools/deployImpact.js";
import { detectAnomaliesHandler } from "./tools/detectAnomalies.js";
import { errorAnalysisHandler } from "./tools/errorAnalysis.js";
import { forecastRiskHandler } from "./tools/forecastRisk.js";
import { incidentTimelineHandler } from "./tools/incidentTimeline.js";
import { oncallBriefHandler } from "./tools/oncallBrief.js";
import { rootCauseHandler } from "./tools/rootCause.js";
import { serviceHealthHandler } from "./tools/serviceHealth.js";
import { sloStatusHandler } from "./tools/sloStatus.js";
import { slowEndpointsHandler } from "./tools/slowEndpoints.js";
import { suggestMonitorsHandler } from "./tools/suggestMonitors.js";
import { whatChangedHandler } from "./tools/whatChanged.js";

// Each entry: name + handler + schemaKey
interface Entry { name: string; handler: any; schemaKey: string; }

const entries: Entry[] = [
  { name: "what_changed",      handler: whatChangedHandler,      schemaKey: "WhatChangedInput" },
  { name: "deploy_impact",     handler: deployImpactHandler,     schemaKey: "DeployImpactInput" },
  { name: "service_health",    handler: serviceHealthHandler,    schemaKey: "ServiceHealthInput" },
  { name: "error_analysis",    handler: errorAnalysisHandler,    schemaKey: "ErrorAnalysisInput" },
  { name: "root_cause",        handler: rootCauseHandler,        schemaKey: "RootCauseInput" },
  { name: "oncall_brief",      handler: oncallBriefHandler,      schemaKey: "OncallBriefInput" },
  { name: "slow_endpoints",    handler: slowEndpointsHandler,    schemaKey: "SlowEndpointsInput" },
  { name: "incident_timeline", handler: incidentTimelineHandler, schemaKey: "IncidentTimelineInput" },
  { name: "slo_status",        handler: sloStatusHandler,        schemaKey: "SloStatusInput" },
  { name: "compare_periods",   handler: comparePeriodsHandler,   schemaKey: "ComparePeriodsInput" },
  { name: "dependency_map",    handler: dependencyMapHandler,    schemaKey: "DependencyMapInput" },
  { name: "forecast_risk",     handler: forecastRiskHandler,     schemaKey: "ForecastRiskInput" },
  { name: "suggest_monitors",  handler: suggestMonitorsHandler,  schemaKey: "SuggestMonitorsInput" },
  { name: "detect_anomalies",  handler: detectAnomaliesHandler,  schemaKey: "DetectAnomaliesInput" },
  { name: "cost_analysis",     handler: costAnalysisHandler,     schemaKey: "CostAnalysisInput" },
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
