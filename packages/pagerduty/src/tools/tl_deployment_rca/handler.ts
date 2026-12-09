import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { DeploymentRcaInput } from "./schema.js";
import type {
  DeploymentRcaParams,
  IncidentMeta,
  IncidentDuration,
  RankedChangeEvent,
  DeploymentEvent,
  MttrAnalysis,
  CausalVerdict,
  ChangeEventBase,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/pagerduty-output.js";
import { noDataError, validateRequiredString } from "../../adapter/pagerduty-errors.js";
import { injectVerdict, renderVerdict, withSkill } from "@hugr-datadog/shared/incident/protocol";
import { buildRcaVerdict } from "./verdict.js";
import { buildSkill } from "./skill.js";

// ─── Internal API shapes ──────────────────────────────────────────

interface RawIncident {
  id: string;
  title: string;
  status: string;
  urgency: string;
  created_at: string;
  resolved_at: string | null;
  service: { id: string; name: string };
  escalation_policy: { id: string; name: string };
}

interface RawChangeEvent {
  id: string;
  summary: string;
  type: string;
  timestamp: string;
  services?: Array<{ id: string; name: string }>;
  links?: Array<{ href: string; text: string }>;
}

interface ServiceMetricData {
  mean_time_to_resolve: number;
  mean_time_to_first_ack: number;
  total_incident_count: number;
  service_id: string;
}

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchIncident(
  ctx: ToolContext<PagerDutyClient>,
  incidentId: string,
): Promise<{ incident: RawIncident }> {
  return ctx.provider.get<{ incident: RawIncident }>(`/incidents/${incidentId}`, {});
}

async function fetchRelatedChangeEvents(
  ctx: ToolContext<PagerDutyClient>,
  incidentId: string,
): Promise<{ change_events: RawChangeEvent[] }> {
  return ctx.provider.get<{ change_events: RawChangeEvent[] }>(
    `/incidents/${incidentId}/related_change_events`,
    {},
  );
}

async function fetchServiceChangeEvents(
  ctx: ToolContext<PagerDutyClient>,
  serviceId: string,
  since: string,
  until: string,
): Promise<{ change_events: RawChangeEvent[] }> {
  return ctx.provider.get<{ change_events: RawChangeEvent[] }>(
    `/services/${serviceId}/change_events`,
    { since, until },
  );
}

async function fetchMetrics(
  ctx: ToolContext<PagerDutyClient>,
  serviceId: string,
  since: string,
  until: string,
): Promise<{ data: ServiceMetricData[] }> {
  return ctx.provider.post<{ data: ServiceMetricData[] }>(
    "/analytics/metrics/incidents/services",
    { filters: { service_ids: [serviceId], created_at: { start: since, end: until } } },
  );
}

// ─── Transformation helpers ───────────────────────────────────────

function extractIncidentMeta(inc: RawIncident): IncidentMeta {
  return {
    id: inc.id,
    title: inc.title,
    status: inc.status,
    urgency: inc.urgency,
    created_at: inc.created_at,
    resolved_at: inc.resolved_at,
    service_id: inc.service.id,
    service_name: inc.service.name,
    escalation_policy_id: inc.escalation_policy.id,
    escalation_policy_name: inc.escalation_policy.name,
  };
}

function computeDuration(meta: IncidentMeta): IncidentDuration {
  if (meta.resolved_at === null) return { duration_seconds: null };
  const duration_seconds =
    (new Date(meta.resolved_at).getTime() - new Date(meta.created_at).getTime()) / 1000;
  return { duration_seconds };
}

interface PreRankedEvent {
  id: string;
  summary: string;
  type: string;
  timestamp: string;
  time_delta_seconds: number;
  proximity_label: string;
  services: Array<{ id: string; name: string }>;
}

function computeRankedChangeEvents(
  events: RawChangeEvent[],
  meta: IncidentMeta,
): RankedChangeEvent[] {
  const createdMs = new Date(meta.created_at).getTime();
  const withDeltas: PreRankedEvent[] = events.map((e) => {
    const eventMs = new Date(e.timestamp).getTime();
    return {
      id: e.id,
      summary: e.summary,
      type: e.type,
      timestamp: e.timestamp,
      time_delta_seconds: Math.abs((eventMs - createdMs) / 1000),
      proximity_label: eventMs < createdMs ? "PRECEDES" : "FOLLOWS",
      services: e.services ?? [],
    };
  });
  withDeltas.sort((a, b) => a.time_delta_seconds - b.time_delta_seconds);
  return withDeltas.slice(0, 10).map((e, i) => ({ rank: i + 1, ...e }));
}

function computeDeploymentTimeline(
  events: RawChangeEvent[],
  meta: IncidentMeta,
  lookbackHours: number,
): DeploymentEvent[] {
  const createdMs = new Date(meta.created_at).getTime();
  const windowMs = lookbackHours * 3600000;
  const filtered = events.filter((e) => {
    const ts = new Date(e.timestamp).getTime();
    return ts >= createdMs - windowMs && ts <= createdMs + windowMs;
  });
  const withPhase: DeploymentEvent[] = filtered.map((e) => ({
    id: e.id,
    summary: e.summary,
    type: e.type,
    timestamp: e.timestamp,
    phase: new Date(e.timestamp).getTime() < createdMs ? "BEFORE_INCIDENT" : "AFTER_INCIDENT",
    services: e.services ?? [],
  }));
  withPhase.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  return withPhase.slice(0, 20);
}

function computeMttrAnalysis(
  data: ServiceMetricData[],
  duration: IncidentDuration,
): MttrAnalysis {
  if (data.length === 0) {
    return {
      baseline_available: false,
      baseline_mttr_seconds: null,
      deviation_pct: null,
      label: "BASELINE_UNAVAILABLE",
    };
  }
  const first = data[0]!;
  const baseline = first.mean_time_to_resolve;
  let deviation_pct: number | null = null;
  let label: string;
  if (duration.duration_seconds !== null) {
    deviation_pct =
      Math.round(((duration.duration_seconds - baseline) / baseline) * 1000) / 10;
    label = deviation_pct > 0 ? "ABOVE_BASELINE" : "BELOW_BASELINE";
  } else {
    label = "UNRESOLVED";
  }
  return {
    baseline_available: true,
    baseline_mttr_seconds: baseline,
    deviation_pct,
    label,
    total_incident_count: first.total_incident_count,
  };
}

function computeCausalVerdict(
  ranked: RankedChangeEvent[],
  timeline: DeploymentEvent[],
  mode: string,
  meta: IncidentMeta,
): CausalVerdict {
  if (mode === "CORRELATION") {
    if (ranked.length === 0) {
      return { verdict: "NO_CLOSE_CORRELATION", top_candidate: null, mode };
    }
    const top = ranked[0]!;
    let verdict: string;
    if (top.time_delta_seconds < 3600 && top.proximity_label === "PRECEDES") {
      verdict = "PROBABLE_CAUSE";
    } else if (top.time_delta_seconds < 7200) {
      verdict = "POSSIBLE_CAUSE";
    } else {
      verdict = "NO_CLOSE_CORRELATION";
    }
    return { verdict, top_candidate: top, mode };
  }
  const beforeEvents = timeline.filter((e) => e.phase === "BEFORE_INCIDENT");
  const createdMs = new Date(meta.created_at).getTime();
  const recentBefore = beforeEvents.find(
    (e) => (createdMs - new Date(e.timestamp).getTime()) / 1000 < 3600,
  );
  let verdict: string;
  if (beforeEvents.length > 0 && recentBefore !== undefined) {
    verdict = "RECENT_DEPLOYMENT";
  } else if (beforeEvents.length > 0) {
    verdict = "DEPLOYMENT_IN_WINDOW";
  } else {
    verdict = "NO_RECENT_DEPLOYMENT";
  }
  const topCandidate = beforeEvents.at(-1) ?? null;
  return { verdict, top_candidate: topCandidate, mode };
}

// ─── Format helpers ───────────────────────────────────────────────

function formatIncidentSummary(meta: IncidentMeta, duration: IncidentDuration): string {
  const durationLine =
    duration.duration_seconds !== null
      ? `Duration: ${duration.duration_seconds}s`
      : "Duration: unresolved";
  return [
    "## Incident Summary",
    `Incident ID: ${meta.id}`,
    `Title: ${meta.title}`,
    `Status: ${meta.status}`,
    `Urgency: ${meta.urgency}`,
    `Service: ${meta.service_name} (${meta.service_id})`,
    `Escalation Policy: ${meta.escalation_policy_name}`,
    `Created At: ${meta.created_at}`,
    `Resolved At: ${meta.resolved_at ?? "unresolved"}`,
    durationLine,
  ].join("\n");
}

function formatCorrelationTable(ranked: RankedChangeEvent[], maxResults: number): string {
  if (ranked.length === 0) {
    return "## Correlated Change Events\nNo ML-correlated change events found.";
  }
  const shown = ranked.slice(0, maxResults);
  const headers = ["Rank", "Summary", "Type", "Timestamp", "Delta (s)", "Proximity", "Services"];
  const rows: Record<string, string>[] = shown.map((e) => ({
    "Rank": String(e.rank),
    "Summary": e.summary,
    "Type": e.type,
    "Timestamp": e.timestamp,
    "Delta (s)": String(e.time_delta_seconds),
    "Proximity": e.proximity_label,
    "Services": e.services.map((s) => s.name).join(", "),
  }));
  return `## Correlated Change Events\n${formatCSV(headers, rows)}`;
}

function formatDeploymentTimeline(timeline: DeploymentEvent[], maxResults: number): string {
  if (timeline.length === 0) {
    return "## Deployment Timeline\nNo change events found in the specified window.";
  }
  const shown = timeline.slice(0, maxResults);
  const lines = shown.map(
    (e) =>
      `[${e.timestamp}] ${e.id} ${e.phase} — ${e.summary} (${e.type}) | Services: ${e.services.map((s) => s.name).join(", ")}`,
  );
  return `## Deployment Timeline\n${lines.join("\n")}`;
}

function formatMttrSection(mttr: MttrAnalysis): string {
  const lines = ["## MTTR Analysis", `Baseline Available: ${mttr.baseline_available}`];
  if (mttr.baseline_available) {
    lines.push(`Baseline MTTR: ${mttr.baseline_mttr_seconds}s`);
    lines.push(
      `Deviation: ${mttr.deviation_pct !== null ? `${mttr.deviation_pct}%` : "n/a"}`,
    );
    lines.push(`Label: ${mttr.label}`);
    if (mttr.total_incident_count !== undefined) {
      lines.push(`Total Incidents (window): ${mttr.total_incident_count}`);
    }
  } else {
    lines.push(`Label: ${mttr.label}`);
  }
  return lines.join("\n");
}

function formatVerdictSection(verdict: CausalVerdict): string {
  const lines = ["## Causal Verdict", `Verdict: ${verdict.verdict}`, `Mode: ${verdict.mode}`];
  if (verdict.top_candidate !== null) {
    const tc = verdict.top_candidate as ChangeEventBase;
    lines.push(`Top Candidate: ${tc.id} — ${tc.summary}`);
  } else {
    lines.push("Top Candidate: none");
  }
  return lines.join("\n");
}

function buildOutput(
  isCorrelation: boolean,
  meta: IncidentMeta,
  duration: IncidentDuration,
  ranked: RankedChangeEvent[],
  timeline: DeploymentEvent[],
  mttr: MttrAnalysis,
  verdict: CausalVerdict,
  maxResults: number,
): string {
  const parts: string[] = [formatIncidentSummary(meta, duration)];
  if (isCorrelation) {
    parts.push(formatCorrelationTable(ranked, maxResults));
  } else {
    parts.push(formatDeploymentTimeline(timeline, maxResults));
  }
  parts.push(formatMttrSection(mttr));
  parts.push(formatVerdictSection(verdict));
  return parts.join("\n\n");
}

// ─── Handler ──────────────────────────────────────────────────────

export const deploymentRcaHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<PagerDutyClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as DeploymentRcaParams;
  validateRequiredString(params.incident_id, "incident_id");
  validateRequiredString(params.mode, "mode");

  // Step 1: Fetch c1 (CRITICAL — sequential)
  const incidentResp = await fetchIncident(ctx, params.incident_id);
  const incident = incidentResp.incident;
  if (!incident) throw noDataError("Incident", params.incident_id);

  // t1 + t2: Extract meta and compute duration
  const meta = extractIncidentMeta(incident);
  const duration = computeDuration(meta);

  // Prepare time windows
  const incidentMs = new Date(meta.created_at).getTime();
  const lookbackMs = params.lookback_hours * 3600000;
  const baselineStart = new Date(Date.now() - params.baseline_days * 86400000).toISOString();
  const now = new Date().toISOString();
  const isCorrelation = params.mode === "CORRELATION";

  // Step 2: Parallel fetch c2/c3 + c4 (Promise.allSettled — Tier C)
  const eventsFetch = isCorrelation
    ? fetchRelatedChangeEvents(ctx, meta.id)
    : fetchServiceChangeEvents(
        ctx,
        meta.service_id,
        new Date(incidentMs - lookbackMs).toISOString(),
        new Date(incidentMs + lookbackMs).toISOString(),
      );

  const [eventsResult, metricsResult] = await Promise.allSettled([
    eventsFetch,
    fetchMetrics(ctx, meta.service_id, baselineStart, now),
  ]);

  const degraded: string[] = [];
  const rawEvents =
    eventsResult.status === "fulfilled" ? (eventsResult.value.change_events ?? []) : [];
  const rawMetrics =
    metricsResult.status === "fulfilled" ? (metricsResult.value.data ?? []) : [];
  if (eventsResult.status === "rejected") {
    degraded.push(isCorrelation ? "RelatedChangeEvents" : "ServiceChangeEvents");
  }
  if (metricsResult.status === "rejected") degraded.push("Analytics");

  // t3/t4: Transform events per mode
  const ranked = isCorrelation ? computeRankedChangeEvents(rawEvents, meta) : [];
  const timeline = isCorrelation
    ? []
    : computeDeploymentTimeline(rawEvents, meta, params.lookback_hours);

  // t5 + t6: MTTR analysis and causal verdict
  const mttr = computeMttrAnalysis(rawMetrics, duration);
  const verdict = computeCausalVerdict(ranked, timeline, params.mode, meta);
  const events = isCorrelation ? ranked : timeline;
  const eventCount = events.length;

  // Step 3: Format output
  const budget = getTokenBudget("detailed", ctx.env);
  const maxResults = getMaxResults("detailed");
  const contextLine = `Showing ${eventCount} change events for incident ${params.incident_id} (${params.mode} mode) — service: ${meta.service_name}`;
  const body = buildOutput(isCorrelation, meta, duration, ranked, timeline, mttr, verdict, maxResults);
  const content = `${contextLine}\n\n${body}`;

  const { content: trimmed, pagination } = enforceTokenBudget(
    content,
    budget,
    eventCount,
    Math.min(eventCount, maxResults),
    0,
  );

  // Step 4: Hints
  const hints: string[] = [
    "CORRELATION mode uses ML-suggested change events from /incidents/{id}/related_change_events, ranked by temporal proximity to incident creation (ascending).",
    "TIMELINE mode fetches all change events for the affected service within ±lookback_hours of incident creation from /services/{id}/change_events.",
    "A time_delta < 3600s (1 hour) with PRECEDES label is classified as PROBABLE_CAUSE; < 7200s (2 hours) as POSSIBLE_CAUSE.",
    "The MTTR baseline is computed using POST /analytics/metrics/incidents/services filtered by the incident's service over the baseline_days window.",
  ];
  if (rawEvents.length === 0 && isCorrelation) {
    hints.push(
      "No ML-correlated change events found for this incident. Consider switching to TIMELINE mode to search the service's deployment history directly.",
    );
  }
  if (verdict.verdict === "PROBABLE_CAUSE") {
    hints.push(
      "Top correlated change event occurred within 1 hour of incident creation — high likelihood of causal relationship.",
    );
  }
  if (verdict.verdict === "POSSIBLE_CAUSE") {
    hints.push(
      "Top correlated change event occurred between 1–2 hours of incident creation — moderate likelihood of causal relationship.",
    );
  }
  if (mttr.deviation_pct !== null && mttr.deviation_pct > 50) {
    hints.push(
      `Incident duration is ${mttr.deviation_pct}% above the ${params.baseline_days}-day MTTR baseline, suggesting exceptional impact relative to the service norm.`,
    );
  }
  if (mttr.label === "BASELINE_UNAVAILABLE") {
    hints.push(
      "MTTR baseline could not be computed (no analytics data for the service in the specified window). Increase baseline_days or verify analytics are enabled.",
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable.`);
  }

  // Step 5: Incident protocol — real onset, cross-system + GitHub join, memory, impact, skill
  const rca = await buildRcaVerdict(ctx, { meta, causal: verdict, mttr, rawEvents, config: params.correlate, degraded });
  return withSkill(
    { content: injectVerdict(trimmed, renderVerdict(rca.verdict)), hints: [rca.verdict.decision, ...hints], pagination },
    buildSkill(rca),
  );
};

void DeploymentRcaInput;
