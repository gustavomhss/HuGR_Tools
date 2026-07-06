import { z } from "zod";
import type { ToolModule } from "@hugr/kernel/tool";
import type { DatadogClient } from "./adapter/client.js";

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

// === Schema map (exported for tests) ===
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

export const tools: ToolModule<unknown, DatadogClient>[] = [
  {
    name: "what_changed",
    description: `Returns all recent changes for a service: deployments, config changes, feature
flags, and monitor state transitions, correlated with metric deltas.

USE this tool when:
- An incident just started and you need to know what changed
- User asks "what happened?", "what changed?", "why did this break?"
- You need the starting point for any investigation
- On-call handoff: "what's been going on with this service?"

DO NOT USE this tool when:
- You need to analyze the IMPACT of a specific deploy (use deploy_impact)
- You need full root cause analysis (use root_cause)
- You need current health status without change history (use service_health)

TRIGGER PATTERNS:
- "what changed", "what happened", "why is this broken", "recent deploys",
  "what's different", "something changed"

<examples>
User: "What changed in checkout-service in the last hour?"
Call: what_changed(service="checkout-service", timeframe="1h")

User: "Did anything change in payments recently?"
Call: what_changed(service="payments-api", timeframe="1h")

User: "Show me everything that happened to auth in the last 24 hours"
Call: what_changed(service="auth-service", timeframe="24h", detail="detailed")
</examples>

<hints>
- This is typically the FIRST tool to call in any investigation.
- Returns CSV with columns: timestamp, type, description, correlation.
- "correlation" column shows temporal matches (e.g., "deploy +-2min before error spike").
- Use deploy_impact for deeper analysis of a specific deploy found here.
- Default timeframe is 1h. For gradual issues, try 24h or 7d.
</hints>`,
    schema: WhatChangedInput,
    handler: whatChangedHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "deploy_impact",
    description: `Analyzes the impact of a specific deployment by comparing metrics, errors, and
latency before vs after the deploy. Shows what got worse (and what got better).

USE this tool when:
- User asks "did this deploy break something?"
- what_changed found a recent deploy and user wants deeper analysis
- User asks about error rate or latency increase after a release
- Post-incident: assessing deploy impact for post-mortem

DO NOT USE this tool when:
- You don't know IF there was a deploy (use what_changed first)
- You need the overall health of a service (use service_health)
- You need root cause across all signals (use root_cause)

TRIGGER PATTERNS:
- "deploy impact", "did the deploy cause", "before vs after", "what broke after deploy",
  "release impact", "regression after deploy"

<examples>
User: "Did the last deploy to checkout break anything?"
Call: deploy_impact(service="checkout-service")

User: "Compare metrics 30 min before and after deploy abc123"
Call: deploy_impact(service="checkout-service", deploy_id="abc123", timeframe="30m")
</examples>

<hints>
- Use what_changed first to find deploys, then deploy_impact for deep analysis.
- Before and after windows are always equal for fair comparison.
- Multiple deploys in the window are flagged in hints.
- Returns CSV with separate before/after sections.
</hints>`,
    schema: DeployImpactInput,
    handler: deployImpactHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "service_health",
    description: `Returns a health snapshot of a service: current metrics (latency, errors,
throughput), SLO status with error budget, active monitors, and recent deploys.

USE this tool when:
- User asks "how is [service] doing?"
- Triage: need quick overview of service state
- Checking if a service is healthy before/after an action
- User asks to list all available services (omit service parameter)

DO NOT USE this tool when:
- You need to know what CHANGED (use what_changed)
- You need deploy impact analysis (use deploy_impact)
- You need endpoint-level latency breakdown (use slow_endpoints)

TRIGGER PATTERNS:
- "health", "status", "how is", "is it healthy", "service status", "overview"

<examples>
User: "How is checkout-service doing?"
Call: service_health(service="checkout-service")

User: "What services do we have?"
Call: service_health()

User: "Give me a full health report for payments"
Call: service_health(service="payments-api", detail="detailed")
</examples>

<hints>
- Status is deterministic: CRITICAL if any critical monitor, DEGRADED if warning
  or SLO budget < 10%, HEALTHY otherwise.
- Omit service to get a list of all available services with 1-word status each.
- SLO shows remaining error budget as percentage.
</hints>`,
    schema: ServiceHealthInput,
    handler: serviceHealthHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "error_analysis",
    description: `Groups errors by root cause using temporal correlation and deployment info,
not just stack traces. Shows which errors are NEW vs pre-existing, which deploy
introduced them, and frequency/trend per error group. Isolated errors are noise
— errors grouped by cause are signal.

USE this tool when:
- User asks "what errors are happening?", "why are we getting errors?"
- Need to distinguish new errors from pre-existing ones
- After a deploy: checking if new error types appeared
- Error rate spiked and you need to understand the composition

DO NOT USE this tool when:
- You need overall service health (use service_health)
- You need full cross-signal investigation (use root_cause)
- You need deploy-specific before/after comparison (use deploy_impact)
- You need latency analysis, not errors (use slow_endpoints)

TRIGGER PATTERNS:
- "errors", "exceptions", "error groups", "new errors", "error rate",
  "what's failing", "stack trace", "error analysis"

<examples>
User: "What errors is checkout-service throwing?"
Call: error_analysis(service="checkout-service")

User: "Show me only critical errors in payments for the last 24h"
Call: error_analysis(service="payments-api", timeframe="24h", severity="critical")

User: "Are there new errors after the last deploy?"
Call: error_analysis(service="checkout-service", timeframe="1h")
</examples>

<hints>
- Errors labeled NEW first appeared within the timeframe. EXISTING means older.
- Deploy correlation uses +-5min timestamp window (temporal, not causal).
- Groups are sorted by count descending (highest volume first).
- Stack traces are truncated to first meaningful frame.
- Returns CSV with columns: error_group, status, count, first_seen, trend, correlated_deploy.
</hints>`,
    schema: ErrorAnalysisInput,
    handler: errorAnalysisHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "root_cause",
    description: `Collects and correlates data from ALL available Datadog sources for a service
and timeframe: deploys, metrics, spans, logs, monitors, dependencies, incidents.
Does not conclude cause — provides all correlated data for the client LLM to
reason over. Use this as the "big gun" when quick tools are not enough.

USE this tool when:
- Quick tools (what_changed, deploy_impact) did not provide enough context
- User asks "why is this service broken?", "full investigation"
- Need cross-signal correlation across all 8 data sources
- Complex incident involving multiple signals and dependencies

DO NOT USE this tool when:
- A quick overview is enough (use what_changed or service_health)
- You only need deploy impact analysis (use deploy_impact)
- You only need error grouping (use error_analysis)
- You only need latency breakdown (use slow_endpoints)

TRIGGER PATTERNS:
- "root cause", "investigate", "full analysis", "why is this broken",
  "deep dive", "all signals", "correlate everything"

<examples>
User: "Do a full investigation of checkout-service"
Call: root_cause(service="checkout-service")

User: "Why is payments-api broken? Check everything including dependencies."
Call: root_cause(service="payments-api", timeframe="1h", include_dependencies=true)

User: "Investigate the last 30 minutes of auth-service, skip dependencies"
Call: root_cause(service="auth-service", timeframe="30m", include_dependencies=false)
</examples>

<hints>
- Queries ALL 8 Datadog APIs in parallel. Slowest tool (5-15s).
- Always uses detailed token budget (5,000 tokens) regardless of params.
- data_completeness section shows which APIs succeeded/failed.
- Strongest temporal correlations are flagged prominently in hints.
- Returns YAML (nested cross-signal data not suited for CSV).
- If any API fails, remaining data is still returned.
</hints>`,
    schema: RootCauseInput,
    handler: rootCauseHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "oncall_brief",
    description: `Generates a consolidated on-call handoff briefing: what happened during the
shift, which services have issues, open incidents, and SLOs burning budget.

USE this tool when:
- On-call rotation: incoming engineer needs context on current state
- User asks "what's going on?", "give me a summary", "brief me"
- Morning standup: need overview of overnight events
- Manager asks for status across all services

DO NOT USE this tool when:
- You need details about a specific service (use service_health)
- You need to investigate a specific incident (use root_cause)
- You need change history for one service (use what_changed)

TRIGGER PATTERNS:
- "on-call brief", "handoff", "what's going on", "summary",
  "status update", "brief me", "overnight recap"

<examples>
User: "I'm starting my on-call shift, what do I need to know?"
Call: oncall_brief(timeframe="8h")

User: "What happened overnight for the payments team?"
Call: oncall_brief(timeframe="12h", team="payments")
</examples>

<hints>
- No service parameter needed — aggregates across all services.
- Use team parameter to filter to a specific team's services.
- action_needed section highlights items requiring human attention.
- Returns YAML format (nested multi-service data).
</hints>`,
    schema: OncallBriefInput,
    handler: oncallBriefHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "slow_endpoints",
    description: `Ranks the slowest endpoints of a service by p99 latency, with delta vs 24h
baseline and request counts.

USE this tool when:
- User asks "why is the service slow?", "which endpoints are slow?"
- p99 latency is high and you need to know which endpoints are responsible
- After deploy_impact shows latency increase, drill down to specific endpoints

DO NOT USE this tool when:
- You need overall service health (use service_health)
- You need to compare before/after a deploy (use deploy_impact)
- You need error analysis, not latency (use error_analysis)

TRIGGER PATTERNS:
- "slow endpoints", "latency", "p99", "which endpoint", "why is it slow"

<examples>
User: "Which endpoints are slow in checkout-service?"
Call: slow_endpoints(service="checkout-service")

User: "Show me endpoints with p99 over 500ms in payments"
Call: slow_endpoints(service="payments-api", min_latency_ms=500)
</examples>

<hints>
- Endpoints ranked by p99 latency (slowest first).
- Delta shows change vs 24h baseline (positive = got slower).
- Use detail="detailed" to see span-level breakdown per endpoint.
- Relies on Spans API (300/h rate limit). May use cached data.
</hints>`,
    schema: SlowEndpointsInput,
    handler: slowEndpointsHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "incident_timeline",
    description: `Builds a unified chronological timeline of an incident by correlating all
signals: deploys, monitor transitions, metric shifts, log spikes, and events.

USE this tool when:
- Post-incident: building a post-mortem timeline
- User asks "what happened during the outage?", "give me a timeline"
- Need to reconstruct the sequence of events for an incident
- Multiple signals fired and you need chronological order

DO NOT USE this tool when:
- No incident occurred — just checking health (use service_health)
- You need root cause analysis (use root_cause)
- You need current changes (use what_changed)

TRIGGER PATTERNS:
- "timeline", "sequence of events", "post-mortem", "what happened during",
  "reconstruct", "chronological"

<examples>
User: "Build a timeline of the checkout outage that started at 14:23"
Call: incident_timeline(service="checkout-service", start_time="2026-03-07T14:23:00Z")

User: "What happened during the last 2 hours for payments?"
Call: incident_timeline(service="payments-api", duration="2h")
</examples>

<hints>
- If start_time is omitted, auto-detects from first monitor alert or anomaly.
- Returns YAML with relative timestamps (T+0, T+3min) for easy reading.
- Eliminates 60-90 min of manual timeline reconstruction.
- Use this data to generate post-mortem documents with the LLM.
</hints>`,
    schema: IncidentTimelineInput,
    handler: incidentTimelineHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "slo_status",
    description: `Reports SLO status per service: target, current attainment, and error-budget consumed/remaining.
Does not project time-to-exhaustion; use forecast_risk for burn-trend extrapolation.

USE this tool when:
- User asks "how are our SLOs?", "error budget status"
- Proactive monitoring: checking if SLOs are at risk
- After an incident: assessing SLO impact
- Planning: deciding if it's safe to deploy

DO NOT USE this tool when:
- You need full service health (use service_health — includes SLOs plus more)
- You need to investigate why SLO is burning (use root_cause or what_changed)

TRIGGER PATTERNS:
- "SLO", "error budget", "burn rate", "availability", "reliability target"

<examples>
User: "How are the SLOs for checkout?"
Call: slo_status(service="checkout-service")

User: "Show me all SLOs that are at risk"
Call: slo_status()
</examples>

<hints>
- Reports error budget consumed/remaining, not a burn-rate projection.
- Does not compute exhaustion_eta; use forecast_risk for burn-trend extrapolation.
- AT_RISK flag on SLOs with < 10% budget remaining.
</hints>`,
    schema: SloStatusInput,
    handler: sloStatusHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "compare_periods",
    description: `Compares metrics between two time periods for the same service. Useful for
before/after analysis, week-over-week trends, or hour-over-hour comparison.

USE this tool when:
- User asks "how does today compare to yesterday?"
- Need before/after comparison for infrastructure change (not deploy — use deploy_impact)
- Week-over-week or day-over-day trend analysis
- User asks "is this normal for this time of day?"

DO NOT USE this tool when:
- Comparing before/after a specific deploy (use deploy_impact)
- Need current health only (use service_health)
- Need forecast/trend projection (use forecast_risk)

TRIGGER PATTERNS:
- "compare", "vs", "versus", "before and after", "week over week",
  "yesterday vs today", "trend", "is this normal"

<examples>
User: "How does checkout compare to yesterday?"
Call: compare_periods(service="checkout-service", preset="today_vs_yesterday")

User: "Compare this hour to the same hour yesterday"
Call: compare_periods(service="checkout-service", preset="this_hour_vs_same_hour_yesterday")
</examples>

<hints>
- Use presets for common comparisons. Use preset="custom" for arbitrary periods.
- Both periods always have equal duration for fair comparison.
- Default metrics: p50, p99, error_rate, throughput. Specify custom metrics if needed.
</hints>`,
    schema: ComparePeriodsInput,
    handler: comparePeriodsHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "dependency_map",
    description: `Shows the dependency graph of a service: upstream services it depends on and
downstream services that depend on it, with optional health status for each.

USE this tool when:
- Need to understand blast radius of an incident
- User asks "what depends on this service?", "what does this call?"
- Investigating cascading failures across services
- Planning maintenance: understanding impact of taking a service down

DO NOT USE this tool when:
- Need health of one service only (use service_health)
- Need root cause investigation (use root_cause — includes dependencies)
- Need latency breakdown (use slow_endpoints)

TRIGGER PATTERNS:
- "dependencies", "depends on", "blast radius", "upstream", "downstream",
  "what calls", "who depends", "service map", "topology"

<examples>
User: "What services depend on checkout?"
Call: dependency_map(service="checkout-service")

User: "Show me the full dependency tree for payments, 3 levels deep"
Call: dependency_map(service="payments-api", depth=3)
</examples>

<hints>
- Default depth is 2 (direct + indirect dependencies). Max is 3.
- Health status adds latency (1 API call per dependency). Disable with include_health=false.
- Circular dependencies are detected and marked.
- Returns YAML (tree structure).
</hints>`,
    schema: DependencyMapInput,
    handler: dependencyMapHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "forecast_risk",
    description: `Identifies services at risk based on metric trends: SLO budget burn rates,
latency trending up, error rates growing, throughput approaching capacity.

USE this tool when:
- Proactive check: "are any services heading toward trouble?"
- Capacity planning: "will we hit limits in the next 7 days?"
- User asks "what should I worry about?"
- Before deploying: checking if any service is already stressed

DO NOT USE this tool when:
- Service is already broken (use root_cause or what_changed)
- Need current health snapshot (use service_health)
- Need SLO details only (use slo_status)

TRIGGER PATTERNS:
- "forecast", "risk", "predict", "capacity", "trending", "what should I worry about",
  "heading toward", "at risk"

<examples>
User: "Are any services at risk?"
Call: forecast_risk()

User: "Will checkout-service have issues in the next 7 days?"
Call: forecast_risk(service="checkout-service", risk_window="7d")
</examples>

<hints>
- Uses linear extrapolation of recent trends. Not ML — deterministic math.
- risk_level: critical (< 24h to threshold), high (< 3d), medium (< 7d), low (> 7d).
- Omit service to scan all services (shows only those with medium+ risk).
- Pairs well with slo_status for detailed SLO assessment.
</hints>`,
    schema: ForecastRiskInput,
    handler: forecastRiskHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "suggest_monitors",
    description: `Flags monitoring-coverage gaps by comparing a service's existing Datadog monitors
against a fixed four-metric checklist (p99, p50, error rate, throughput). The Service
Catalog supplies service names, not the metric set. Read-only — does not create or modify monitors.

USE this tool when:
- Auditing monitor coverage ("what metrics are unmonitored?")
- User asks "do I have monitors for checkout-service?"
- Planning monitoring improvements before an incident occurs
- Checking if a newly deployed service has adequate monitoring

DO NOT USE this tool when:
- Need to create monitors (not supported — use Datadog UI)
- Need current monitor alert status (use service_health)
- Investigating an active incident (use what_changed or root_cause)

TRIGGER PATTERNS:
- "monitor coverage", "missing monitors", "unmonitored", "gaps",
  "should I add monitors", "monitoring audit", "what needs monitoring"

<examples>
User: "Does checkout-service have adequate monitoring?"
Call: suggest_monitors(service="checkout-service")

User: "Which services have the worst monitoring coverage?"
Call: suggest_monitors()
</examples>

<hints>
- Omit service to scan all services (returns top 20 by gap count).
- Coverage = (checklist metrics with a monitor / four checklist metrics) as percentage.
- Checklist is fixed: p99, p50, error rate, throughput.
</hints>`,
    schema: SuggestMonitorsInput,
    handler: suggestMonitorsHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "detect_anomalies",
    description: `Detects statistical anomalies in service metrics using sigma deviation from a
rolling baseline, then correlates each anomaly with events (deploys, config
changes, alerts) in a ±5-minute window. Returns factual data — the client LLM
interprets causation.

USE this tool when:
- "Anything unusual with checkout-service?"
- Scanning for anomalies after an alert fires
- Checking if a metric is behaving normally or deviating
- Need to find what changed around the time a metric spiked

DO NOT USE this tool when:
- Already know the root cause (use root_cause for full investigation)
- Need current health overview (use service_health)
- Comparing two explicit time periods (use compare_periods)
- Need deploy-specific impact (use deploy_impact)

TRIGGER PATTERNS:
- "anomaly", "unusual", "abnormal", "spike", "deviation", "outlier",
  "is this normal", "anything weird", "sigma"

<examples>
User: "Anything unusual with checkout-service in the last 24h?"
Call: detect_anomalies(service="checkout-service")

User: "Is the error rate for payments-api abnormal? Be very sensitive."
Call: detect_anomalies(service="payments-api", metric="error_rate", sensitivity="high")
</examples>

<hints>
- Sensitivity controls detection threshold: high (1.5σ) catches more, low (3σ) only extremes.
- Correlated events appear in ±5min window — temporal proximity, not causation.
- Omit metric to scan all key metrics (latency, error_rate, throughput, saturation).
- Baseline is rolling average over the timeframe period.
</hints>`,
    schema: DetectAnomaliesInput,
    handler: detectAnomaliesHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "cost_analysis",
    description: `Shows estimated Datadog cost breakdown by service: hosts, custom metrics, log
ingestion volume, span volume, and indexed logs. Uses the Usage Metering API
for volume data and published list pricing for cost estimates. Does not access
actual billing — costs are estimates only.

USE this tool when:
- "How much is Datadog costing us?"
- Need cost breakdown by service or category
- Identifying top cost drivers across the organization
- Checking if a specific service is disproportionately expensive

DO NOT USE this tool when:
- Need exact billing amounts (use Datadog billing UI directly)
- Need cost reduction recommendations (server provides data, not advice)
- Capacity planning (use forecast_risk for trend-based projections)

TRIGGER PATTERNS:
- "cost", "spending", "expensive", "bill", "usage", "how much",
  "cost breakdown", "top cost drivers", "Datadog bill"

<examples>
User: "How much is Datadog costing us this month?"
Call: cost_analysis(timeframe="30d")

User: "What's the cost breakdown for checkout-service?"
Call: cost_analysis(service="checkout-service", timeframe="30d")
</examples>

<hints>
- Costs are estimates based on published list pricing, not actual contract rates.
- Omit service for org-wide top 20 services by cost.
- Categories: hosts, custom_metrics, log_ingestion, apm_spans, indexed_logs.
</hints>`,
    schema: CostAnalysisInput,
    handler: costAnalysisHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
];

export const toolByName: Record<string, ToolModule<unknown, DatadogClient>> = Object.fromEntries(
  tools.map((t) => [t.name, t]),
);
