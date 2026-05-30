import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { PerformanceReportInput } from "./schema.js";
import type { PerformanceReportParams } from "./types.js";
import type {
  ServiceMetric,
  TeamMetric,
  ResponderMetric,
  ServiceMetricsResponse,
  TeamMetricsResponse,
  ResponderMetricsResponse,
  IncidentsResponse,
  ServicesResponse,
  TeamsResponse,
  EscalationPolicy,
  EscalationPolicyResponse,
  EnrichedServiceMetric,
  EnrichedTeamMetric,
  EnrichedResponderMetric,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/pagerduty-output.js";
import { noDataError, validateRequiredString } from "../../adapter/pagerduty-errors.js";

// ─── Compute helpers ──────────────────────────────────────────────

function secToMin(sec: number): number {
  return Math.round((sec / 60) * 10) / 10;
}

function computeMedian(sorted: number[]): number {
  if (sorted.length === 0) return 0;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0
    ? (sorted[mid] ?? 0)
    : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

// ─── Enrich + outlier helpers ─────────────────────────────────────

function enrichServiceMetrics(
  metrics: ServiceMetric[],
  serviceMap: Map<string, string>,
): EnrichedServiceMetric[] {
  const sortedVals = [...metrics].map((m) => m.mean_time_to_resolve).sort((a, b) => a - b);
  const median = computeMedian(sortedVals);
  return metrics.map((m) => ({
    ...m,
    service_name: serviceMap.get(m.service_id) ?? m.service_id,
    mttr_min: secToMin(m.mean_time_to_resolve),
    mttfa_min: secToMin(m.mean_time_to_first_ack),
    is_outlier: median > 0 && m.mean_time_to_resolve > 2 * median,
  }));
}

function enrichTeamMetrics(
  metrics: TeamMetric[],
  teamMap: Map<string, string>,
): EnrichedTeamMetric[] {
  const sortedVals = [...metrics].map((m) => m.mean_time_to_resolve).sort((a, b) => a - b);
  const median = computeMedian(sortedVals);
  return metrics.map((m) => ({
    ...m,
    team_name: teamMap.get(m.team_id) ?? m.team_id,
    mttr_min: secToMin(m.mean_time_to_resolve),
    mttfa_min: secToMin(m.mean_time_to_first_ack),
    is_outlier: median > 0 && m.mean_time_to_resolve > 2 * median,
  }));
}

function enrichResponderMetrics(metrics: ResponderMetric[]): EnrichedResponderMetric[] {
  const sortedVals = [...metrics].map((m) => m.mean_time_to_resolve).sort((a, b) => a - b);
  const median = computeMedian(sortedVals);
  return metrics.map((m) => ({
    ...m,
    mttr_min: secToMin(m.mean_time_to_resolve),
    mttfa_min: secToMin(m.mean_time_to_first_ack),
    is_outlier: median > 0 && m.mean_time_to_resolve > 2 * median,
  }));
}

// ─── Sort helper ──────────────────────────────────────────────────

function sortByIncidentCount<T extends { total_incident_count: number; mean_time_to_resolve: number }>(
  items: T[],
): T[] {
  return [...items].sort((a, b) =>
    b.total_incident_count !== a.total_incident_count
      ? b.total_incident_count - a.total_incident_count
      : b.mean_time_to_resolve - a.mean_time_to_resolve,
  );
}

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchServiceMetrics(
  ctx: ToolContext<PagerDutyClient>,
  params: PerformanceReportParams,
): Promise<ServiceMetricsResponse> {
  const filters: Record<string, unknown> = {
    created_at_start: params.since,
    created_at_end: params.until,
  };
  if (params.service_ids && params.service_ids.length > 0) {
    filters["service_ids"] = params.service_ids;
  }
  return ctx.provider.post<ServiceMetricsResponse>("/analytics/metrics/incidents/services", {
    filters,
    aggregate_unit: params.aggregate_unit,
    limit: params.limit,
  });
}

async function fetchTeamMetrics(
  ctx: ToolContext<PagerDutyClient>,
  params: PerformanceReportParams,
): Promise<TeamMetricsResponse> {
  const filters: Record<string, unknown> = {
    created_at_start: params.since,
    created_at_end: params.until,
  };
  if (params.team_ids && params.team_ids.length > 0) {
    filters["team_ids"] = params.team_ids;
  }
  return ctx.provider.post<TeamMetricsResponse>("/analytics/metrics/incidents/teams", {
    filters,
    aggregate_unit: params.aggregate_unit,
    limit: params.limit,
  });
}

async function fetchResponderMetrics(
  ctx: ToolContext<PagerDutyClient>,
  params: PerformanceReportParams,
): Promise<ResponderMetricsResponse> {
  const filters: Record<string, unknown> = {
    created_at_start: params.since,
    created_at_end: params.until,
  };
  if (params.team_ids && params.team_ids.length > 0) {
    filters["team_ids"] = params.team_ids;
  }
  return ctx.provider.post<ResponderMetricsResponse>("/analytics/metrics/responders/all", {
    filters,
    aggregate_unit: params.aggregate_unit,
    limit: params.limit,
  });
}

async function fetchIncidents(
  ctx: ToolContext<PagerDutyClient>,
  params: PerformanceReportParams,
): Promise<IncidentsResponse> {
  const queryParams: Record<string, string> = {
    since: params.since,
    until: params.until,
    limit: String(params.limit),
  };
  if (params.service_ids) {
    for (const id of params.service_ids) queryParams["service_ids[]"] = id;
  }
  if (params.team_ids) {
    for (const id of params.team_ids) queryParams["team_ids[]"] = id;
  }
  return ctx.provider.get<IncidentsResponse>("/incidents", queryParams);
}

async function fetchServices(
  ctx: ToolContext<PagerDutyClient>,
  params: PerformanceReportParams,
): Promise<ServicesResponse> {
  const queryParams: Record<string, string> = { limit: "100" };
  if (params.team_ids) {
    for (const id of params.team_ids) queryParams["team_ids[]"] = id;
  }
  return ctx.provider.get<ServicesResponse>("/services", queryParams);
}

async function fetchTeams(ctx: ToolContext<PagerDutyClient>): Promise<TeamsResponse> {
  return ctx.provider.get<TeamsResponse>("/teams", { limit: "100" });
}

async function fetchEscalationPolicy(
  ctx: ToolContext<PagerDutyClient>,
  policyId: string,
): Promise<EscalationPolicyResponse> {
  return ctx.provider.get<EscalationPolicyResponse>(`/escalation_policies/${policyId}`);
}

// ─── Output builders ──────────────────────────────────────────────

function buildServiceTable(metrics: EnrichedServiceMetric[]): string {
  const headers = ["Service", "Incidents", "MTTR (min)", "MTTFA (min)", "Outlier"];
  const rows: Record<string, string>[] = metrics.map((m) => ({
    "Service": m.service_name,
    "Incidents": String(m.total_incident_count),
    "MTTR (min)": String(m.mttr_min),
    "MTTFA (min)": String(m.mttfa_min),
    "Outlier": m.is_outlier ? "yes" : "no",
  }));
  return metrics.length > 0 ? formatCSV(headers, rows) : "(no data)";
}

function buildTeamTable(metrics: EnrichedTeamMetric[]): string {
  const headers = ["Team", "Incidents", "MTTR (min)", "MTTFA (min)", "Outlier"];
  const rows: Record<string, string>[] = metrics.map((m) => ({
    "Team": m.team_name,
    "Incidents": String(m.total_incident_count),
    "MTTR (min)": String(m.mttr_min),
    "MTTFA (min)": String(m.mttfa_min),
    "Outlier": m.is_outlier ? "yes" : "no",
  }));
  return metrics.length > 0 ? formatCSV(headers, rows) : "(no data)";
}

function buildResponderTable(metrics: EnrichedResponderMetric[]): string {
  const headers = ["Responder", "Incidents", "MTTR (min)", "MTTFA (min)", "Outlier"];
  const rows: Record<string, string>[] = metrics.map((m) => ({
    "Responder": m.responder_name,
    "Incidents": String(m.total_incident_count),
    "MTTR (min)": String(m.mttr_min),
    "MTTFA (min)": String(m.mttfa_min),
    "Outlier": m.is_outlier ? "yes" : "no",
  }));
  return metrics.length > 0 ? formatCSV(headers, rows) : "(no data)";
}

function buildEscalationPolicySection(policy: EscalationPolicy): string {
  const lines = [
    "## Escalation Policy Details",
    `ID: ${policy.id}`,
    `Name: ${policy.name}`,
    `Description: ${policy.description || "—"}`,
    `Loops: ${policy.num_loops}`,
    `Teams: ${policy.teams.map((t) => t.name).join(", ") || "—"}`,
    `Rules: ${policy.escalation_rules.length}`,
  ];
  for (let i = 0; i < policy.escalation_rules.length; i++) {
    const rule = policy.escalation_rules[i]!;
    const targets = rule.targets.map((t) => t.name).join(", ") || "—";
    lines.push(`Rule ${i + 1}: ${rule.escalation_delay_in_minutes} min delay — targets: ${targets}`);
  }
  return lines.join("\n");
}

function buildContent(
  params: PerformanceReportParams,
  svcCount: number,
  teamCount: number,
  responderCount: number,
  totalIncidents: number,
  shownServices: EnrichedServiceMetric[],
  shownTeams: EnrichedTeamMetric[],
  shownResponders: EnrichedResponderMetric[],
  escalationPolicy: EscalationPolicy | null,
): string {
  const ctx =
    `Performance report for ${params.since} → ${params.until} | ` +
    `${svcCount} services, ${teamCount} teams, ${responderCount} responders | ` +
    `${totalIncidents} total incidents`;

  const sections = [
    ctx,
    "",
    "## Service Performance",
    buildServiceTable(shownServices),
    "",
    "## Team Performance",
    buildTeamTable(shownTeams),
    "",
    "## Responder Load",
    buildResponderTable(shownResponders),
  ];

  if (escalationPolicy) {
    sections.push("", buildEscalationPolicySection(escalationPolicy));
  }

  return sections.join("\n");
}

function buildHints(
  outlierServiceCount: number,
  outlierTeamCount: number,
  outlierResponderCount: number,
  totalIncidents: number,
  degraded: string[],
): string[] {
  const hints: string[] = [
    "MTTR and MTTFA values are displayed in minutes (converted from seconds returned by the API).",
    "Outlier threshold: mean_time_to_resolve exceeds 2x the median across the same reporting dimension.",
    "Analytics endpoints use POST with a JSON body; date range is passed via filters.created_at_start and filters.created_at_end.",
    "The Escalation Policy Details section only appears when escalation_policy_id is provided.",
  ];
  if (outlierServiceCount > 0) {
    hints.push(
      `${outlierServiceCount} service(s) have MTTR exceeding 2x the median — investigate these services first for reliability improvements.`,
    );
  }
  if (outlierTeamCount > 0) {
    hints.push(
      `${outlierTeamCount} team(s) show above-median response times — consider scheduling team-level process reviews.`,
    );
  }
  if (outlierResponderCount > 0) {
    hints.push(
      `${outlierResponderCount} responder(s) are handling a disproportionate incident load — review on-call rotation balance to reduce burn-out risk.`,
    );
  }
  if (totalIncidents === 0) {
    hints.push(
      "No incidents found for the specified time range and filters. Verify the since/until parameters and filter IDs.",
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ──────────────────────────────────────────────────────

export const performanceReportHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<PagerDutyClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as PerformanceReportParams;
  validateRequiredString(params.since, "since");
  validateRequiredString(params.until, "until");

  // ── Step 1: Fetch data ──────────────────────────────────────────
  const [r1, r2, r3, r4, r5, r6] = await Promise.allSettled([
    fetchServiceMetrics(ctx, params),
    fetchTeamMetrics(ctx, params),
    fetchResponderMetrics(ctx, params),
    fetchIncidents(ctx, params),
    fetchServices(ctx, params),
    fetchTeams(ctx),
  ]);

  if (r1.status === "rejected") {
    throw noDataError("IncidentMetric", "services analytics");
  }

  const serviceMetricsRaw = r1.value.data ?? [];
  const teamMetricsRaw = r2.status === "fulfilled" ? (r2.value.data ?? []) : [];
  const responderMetricsRaw = r3.status === "fulfilled" ? (r3.value.data ?? []) : [];
  const incidentTotal = r4.status === "fulfilled" ? (r4.value.total ?? 0) : 0;
  const services = r5.status === "fulfilled" ? (r5.value.services ?? []) : [];
  const teams = r6.status === "fulfilled" ? (r6.value.teams ?? []) : [];

  const degraded: string[] = [];
  if (r2.status === "rejected") degraded.push("TeamMetrics");
  if (r3.status === "rejected") degraded.push("ResponderMetrics");
  if (r4.status === "rejected") degraded.push("Incidents");
  if (r5.status === "rejected") degraded.push("Services");
  if (r6.status === "rejected") degraded.push("Teams");

  // c7: OPTIONAL — only when escalation_policy_id is provided
  let escalationPolicy: EscalationPolicy | null = null;
  if (params.escalation_policy_id) {
    const [r7] = await Promise.allSettled([
      fetchEscalationPolicy(ctx, params.escalation_policy_id),
    ]);
    if (r7.status === "fulfilled") {
      escalationPolicy = r7.value.escalation_policy ?? null;
    }
  }

  // ── Step 2: Transform ───────────────────────────────────────────
  // t1, t2, t3: filter zero-incident entries
  const serviceMetrics = serviceMetricsRaw.filter((m) => m.total_incident_count > 0);
  const teamMetrics = teamMetricsRaw.filter((m) => m.total_incident_count > 0);
  const responderMetrics = responderMetricsRaw.filter((m) => m.total_incident_count > 0);

  // t4, t5: build lookup maps for enrichment
  const serviceMap = new Map(services.map((s) => [s.id, s.name]));
  const teamMap = new Map(teams.map((t) => [t.id, t.name]));

  // t6, t7, t8: enrich + compute outliers + convert sec→min
  const enrichedServices = enrichServiceMetrics(serviceMetrics, serviceMap);
  const enrichedTeams = enrichTeamMetrics(teamMetrics, teamMap);
  const enrichedResponders = enrichResponderMetrics(responderMetrics);

  // t9, t10, t11: sort by total_incident_count DESC, MTTR DESC secondary
  const sortedServices = sortByIncidentCount(enrichedServices);
  const sortedTeams = sortByIncidentCount(enrichedTeams);
  const sortedResponders = sortByIncidentCount(enrichedResponders);

  // t12: aggregate summary
  const outlierServiceCount = sortedServices.filter((m) => m.is_outlier).length;
  const outlierTeamCount = sortedTeams.filter((m) => m.is_outlier).length;
  const outlierResponderCount = sortedResponders.filter((m) => m.is_outlier).length;

  // ── Step 3: Format output ───────────────────────────────────────
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");

  const shownServices = sortedServices.slice(0, maxResults);
  const shownTeams = sortedTeams.slice(0, maxResults);
  const shownResponders = sortedResponders.slice(0, maxResults);

  const totalItems = sortedServices.length + sortedTeams.length + sortedResponders.length;
  const shownItems = shownServices.length + shownTeams.length + shownResponders.length;

  const content = buildContent(
    params,
    sortedServices.length,
    sortedTeams.length,
    sortedResponders.length,
    incidentTotal,
    shownServices,
    shownTeams,
    shownResponders,
    escalationPolicy,
  );

  const { content: trimmed, pagination } = enforceTokenBudget(
    content,
    budget,
    totalItems,
    shownItems,
    0,
  );

  // ── Step 4: Hints ───────────────────────────────────────────────
  const hints = buildHints(
    outlierServiceCount,
    outlierTeamCount,
    outlierResponderCount,
    incidentTotal,
    degraded,
  );

  return { content: trimmed, hints, pagination };
};

void PerformanceReportInput;
