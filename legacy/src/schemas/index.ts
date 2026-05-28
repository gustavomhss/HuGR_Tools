// SS-004: All 15 Zod input schemas — exact match to spec P08

import { z } from "zod";

// === Tool 01: what_changed (FREE) ===
export const WhatChangedInput = z.object({
  service: z.string()
    .min(1)
    .describe("Service name as it appears in Datadog (e.g. 'checkout-service')"),
  timeframe: z.enum(["5m", "15m", "1h", "6h", "24h", "7d"])
    .default("1h")
    .describe("How far back to look for changes. Default: 1h."),
  environment: z.enum(["production", "staging", "development"])
    .default("production")
    .describe("Target environment. Default: production."),
  detail: z.enum(["concise", "detailed"])
    .default("concise")
    .describe("Output verbosity. 'concise'=top changes only. 'detailed'=all changes with metrics."),
});
export type WhatChangedParams = z.infer<typeof WhatChangedInput>;

// === Tool 02: deploy_impact (PRO) ===
export const DeployImpactInput = z.object({
  service: z.string()
    .min(1)
    .describe("Service name in Datadog"),
  deploy_id: z.string()
    .optional()
    .describe("Specific deploy event ID. If omitted, uses most recent deploy."),
  timeframe: z.enum(["15m", "30m", "1h", "3h"])
    .default("1h")
    .describe("Comparison window after deploy. Before window is auto-matched."),
  environment: z.enum(["production", "staging", "development"])
    .default("production")
    .describe("Target environment"),
  detail: z.enum(["concise", "detailed"])
    .default("concise")
    .describe("'concise'=key deltas only. 'detailed'=all metrics, spans, and logs."),
});
export type DeployImpactParams = z.infer<typeof DeployImpactInput>;

// === Tool 03: service_health (FREE) ===
export const ServiceHealthInput = z.object({
  service: z.string()
    .optional()
    .describe("Service name. Omit to list all available services with 1-word status each."),
  environment: z.enum(["production", "staging", "development"])
    .default("production")
    .describe("Target environment"),
  detail: z.enum(["concise", "detailed"])
    .default("concise")
    .describe("'concise'=key metrics. 'detailed'=full breakdown with dependencies."),
});
export type ServiceHealthParams = z.infer<typeof ServiceHealthInput>;

// === Tool 04: error_analysis (PRO) ===
export const ErrorAnalysisInput = z.object({
  service: z.string()
    .min(1)
    .describe("Service name in Datadog"),
  timeframe: z.enum(["15m", "1h", "6h", "24h", "7d"])
    .default("1h")
    .describe("Lookback window for error analysis"),
  environment: z.enum(["production", "staging", "development"])
    .default("production"),
  severity: z.enum(["all", "error", "critical"])
    .default("all")
    .describe("Filter by severity level"),
  detail: z.enum(["concise", "detailed"])
    .default("concise"),
});
export type ErrorAnalysisParams = z.infer<typeof ErrorAnalysisInput>;

// === Tool 05: root_cause (PRO) ===
export const RootCauseInput = z.object({
  service: z.string()
    .min(1)
    .describe("Primary service to investigate"),
  timeframe: z.enum(["15m", "30m", "1h", "3h", "6h"])
    .default("1h")
    .describe("Investigation window"),
  environment: z.enum(["production", "staging", "development"])
    .default("production"),
  include_dependencies: z.boolean()
    .default(true)
    .describe("Include upstream/downstream dependency health"),
});
export type RootCauseParams = z.infer<typeof RootCauseInput>;

// === Tool 06: oncall_brief (PRO) ===
export const OncallBriefInput = z.object({
  timeframe: z.enum(["4h", "8h", "12h", "24h"])
    .default("8h")
    .describe("Period to summarize (typically one shift). Default: 8h."),
  environment: z.enum(["production", "staging", "development"])
    .default("production"),
  team: z.string()
    .optional()
    .describe("Filter to a specific team's services. Omit for all."),
  detail: z.enum(["concise", "detailed"])
    .default("concise"),
});
export type OncallBriefParams = z.infer<typeof OncallBriefInput>;

// === Tool 07: slow_endpoints (PRO) ===
export const SlowEndpointsInput = z.object({
  service: z.string()
    .min(1)
    .describe("Service name in Datadog"),
  timeframe: z.enum(["5m", "15m", "1h", "6h", "24h"])
    .default("1h"),
  environment: z.enum(["production", "staging", "development"])
    .default("production"),
  min_latency_ms: z.number()
    .optional()
    .describe("Only show endpoints with p99 above this threshold"),
  detail: z.enum(["concise", "detailed"])
    .default("concise"),
});
export type SlowEndpointsParams = z.infer<typeof SlowEndpointsInput>;

// === Tool 08: incident_timeline (PRO) ===
export const IncidentTimelineInput = z.object({
  service: z.string()
    .min(1)
    .describe("Service affected by the incident"),
  start_time: z.string()
    .optional()
    .describe("Incident start time (ISO 8601). If omitted, auto-detects from first anomalous signal."),
  duration: z.enum(["30m", "1h", "2h", "4h", "8h"])
    .default("2h")
    .describe("How long to capture in the timeline"),
  environment: z.enum(["production", "staging", "development"])
    .default("production"),
});
export type IncidentTimelineParams = z.infer<typeof IncidentTimelineInput>;

// === Tool 09: slo_status (FREE) ===
export const SloStatusInput = z.object({
  service: z.string()
    .optional()
    .describe("Service name. Omit to see all SLOs across all services."),
  timeframe: z.enum(["7d", "30d", "90d"])
    .default("30d")
    .describe("SLO evaluation window"),
  environment: z.enum(["production", "staging", "development"])
    .default("production"),
});
export type SloStatusParams = z.infer<typeof SloStatusInput>;

// === Tool 10: compare_periods (PRO) ===
export const ComparePeriodsInput = z.object({
  service: z.string().min(1),
  preset: z.enum([
    "today_vs_yesterday",
    "this_week_vs_last_week",
    "this_hour_vs_last_hour",
    "this_hour_vs_same_hour_yesterday",
    "custom",
  ])
    .default("this_hour_vs_last_hour")
    .describe("Comparison preset. Use 'custom' with custom_a/custom_b for arbitrary periods."),
  custom_a: z.string()
    .optional()
    .describe("Start of period A (ISO 8601). Required if preset='custom'."),
  custom_b: z.string()
    .optional()
    .describe("Start of period B (ISO 8601). Required if preset='custom'. Duration matches period A."),
  duration: z.enum(["1h", "6h", "24h", "7d"])
    .optional()
    .describe("Duration of each period. Required if preset='custom'. Ignored for named presets."),
  environment: z.enum(["production", "staging", "development"])
    .default("production"),
});
export type ComparePeriodsParams = z.infer<typeof ComparePeriodsInput>;

// === Tool 11: dependency_map (PRO) ===
export const DependencyMapInput = z.object({
  service: z.string().min(1),
  depth: z.number().int().min(1).max(3).default(2)
    .describe("How many levels of dependencies to traverse. Default: 2."),
  environment: z.enum(["production", "staging", "development"])
    .default("production"),
  include_health: z.boolean().default(true)
    .describe("Include health status for each dependency"),
});
export type DependencyMapParams = z.infer<typeof DependencyMapInput>;

// === Tool 12: forecast_risk (PRO) ===
export const ForecastRiskInput = z.object({
  service: z.string()
    .optional()
    .describe("Specific service. Omit to scan all services."),
  risk_window: z.enum(["24h", "7d", "30d"])
    .default("7d")
    .describe("How far ahead to forecast based on trends"),
  environment: z.enum(["production", "staging", "development"])
    .default("production"),
});
export type ForecastRiskParams = z.infer<typeof ForecastRiskInput>;

// === Tool 13: suggest_monitors (PRO) ===
export const SuggestMonitorsInput = z.object({
  service: z.string()
    .optional()
    .describe("Specific service. Omit to scan all."),
  environment: z.enum(["production", "staging", "development"])
    .default("production"),
});
export type SuggestMonitorsParams = z.infer<typeof SuggestMonitorsInput>;

// === Tool 14: detect_anomalies (PRO) ===
export const DetectAnomaliesInput = z.object({
  service: z.string().min(1),
  metric: z.string()
    .optional()
    .describe("Specific metric. Omit to scan all key metrics."),
  timeframe: z.enum(["1h", "6h", "24h", "7d"])
    .default("24h"),
  sensitivity: z.enum(["low", "medium", "high"])
    .default("medium")
    .describe("Anomaly detection sensitivity. low=3sigma, medium=2sigma, high=1.5sigma."),
  environment: z.enum(["production", "staging", "development"])
    .default("production"),
});
export type DetectAnomaliesParams = z.infer<typeof DetectAnomaliesInput>;

// === Tool 15: cost_analysis (PRO) ===
export const CostAnalysisInput = z.object({
  service: z.string()
    .optional()
    .describe("Specific service. Omit for org-wide cost overview."),
  timeframe: z.enum(["24h", "7d", "30d"])
    .default("30d"),
  environment: z.enum(["production", "staging", "development"])
    .default("production"),
});
export type CostAnalysisParams = z.infer<typeof CostAnalysisInput>;

// === Schema registry (for tool router) ===
export const TOOL_SCHEMAS = {
  what_changed: WhatChangedInput,
  deploy_impact: DeployImpactInput,
  service_health: ServiceHealthInput,
  error_analysis: ErrorAnalysisInput,
  root_cause: RootCauseInput,
  oncall_brief: OncallBriefInput,
  slow_endpoints: SlowEndpointsInput,
  incident_timeline: IncidentTimelineInput,
  slo_status: SloStatusInput,
  compare_periods: ComparePeriodsInput,
  dependency_map: DependencyMapInput,
  forecast_risk: ForecastRiskInput,
  suggest_monitors: SuggestMonitorsInput,
  detect_anomalies: DetectAnomaliesInput,
  cost_analysis: CostAnalysisInput,
} as const;

export type ToolName = keyof typeof TOOL_SCHEMAS;
