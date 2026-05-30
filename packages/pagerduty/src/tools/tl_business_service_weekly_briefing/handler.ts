import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { BusinessServiceWeeklyBriefingInput } from "./schema.js";
import type { BusinessServiceWeeklyBriefingParams } from "./types.js";
import type {
  BusinessServiceRecord,
  IncidentRecord,
  EnrichedBusinessService,
  BusinessServicesResponse,
  IncidentsResponse,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/pagerduty-output.js";
import { noDataError } from "../../adapter/pagerduty-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchAllBusinessServices(ctx: ToolContext<PagerDutyClient>): Promise<BusinessServiceRecord[]> {
  const all: BusinessServiceRecord[] = [];
  let offset = 0;
  let more = true;
  while (more) {
    const resp = await ctx.provider.get<BusinessServicesResponse>("/business_services", {
      limit: "100",
      offset: String(offset),
    });
    all.push(...(resp.business_services ?? []));
    more = resp.more ?? false;
    offset += 100;
  }
  return all;
}

async function fetchAllIncidents(
  ctx: ToolContext<PagerDutyClient>,
  params: BusinessServiceWeeklyBriefingParams,
): Promise<IncidentRecord[]> {
  const all: IncidentRecord[] = [];
  let offset = 0;
  let more = true;
  const since = params.since ?? new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const until = params.until ?? new Date().toISOString();
  const statuses = params.statuses ?? ["triggered", "acknowledged", "resolved"];
  const statusQuery = statuses.map((s) => `statuses[]=${encodeURIComponent(s)}`).join("&");
  while (more) {
    const resp = await ctx.provider.get<IncidentsResponse>(
      `/incidents?${statusQuery}`,
      { since, until, limit: "100", offset: String(offset), "include[]": "business_services" },
    );
    all.push(...(resp.incidents ?? []));
    more = resp.more ?? false;
    offset += 100;
  }
  return all;
}

// ─── Transform helpers ───────────────────────────────────────────

function groupIncidentsByBusinessService(incidents: IncidentRecord[]): Map<string, IncidentRecord[]> {
  const map = new Map<string, IncidentRecord[]>();
  for (const incident of incidents) {
    const bizSvcs = incident.business_services;
    if (!bizSvcs || bizSvcs.length === 0) {
      const existing = map.get("__unassigned") ?? [];
      existing.push(incident);
      map.set("__unassigned", existing);
    } else {
      for (const bs of bizSvcs) {
        const existing = map.get(bs.id) ?? [];
        existing.push(incident);
        map.set(bs.id, existing);
      }
    }
  }
  return map;
}

function enrichBusinessService(
  bs: BusinessServiceRecord,
  incidents: IncidentRecord[],
): EnrichedBusinessService {
  const triggered_count = incidents.filter((i) => i.status === "triggered").length;
  const acknowledged_count = incidents.filter((i) => i.status === "acknowledged").length;
  const resolved_count = incidents.filter((i) => i.status === "resolved").length;
  const high_urgency_count = incidents.filter(
    (i) => i.urgency === "high" && i.status !== "resolved",
  ).length;
  return {
    id: bs.id,
    name: bs.name,
    description: bs.description,
    point_of_contact: bs.point_of_contact,
    team_name: bs.team?.name,
    triggered_count,
    acknowledged_count,
    resolved_count,
    high_urgency_count,
    total_incident_count: triggered_count + acknowledged_count + resolved_count,
    incidents_list: incidents,
  };
}

// ─── Format helpers ───────────────────────────────────────────────

function buildServiceTable(sorted: EnrichedBusinessService[], maxResults: number): string {
  const shown = sorted.slice(0, maxResults);
  const headers = ["Service", "Owner", "Triggered", "Acknowledged", "Resolved (Period)", "High Urgency"];
  const rows: Record<string, string>[] = shown.map((s) => ({
    "Service": s.name,
    "Owner": s.point_of_contact ?? "N/A",
    "Triggered": String(s.triggered_count),
    "Acknowledged": String(s.acknowledged_count),
    "Resolved (Period)": String(s.resolved_count),
    "High Urgency": String(s.high_urgency_count),
  }));
  return formatCSV(headers, rows);
}

function buildActiveIncidentsList(sorted: EnrichedBusinessService[]): string {
  const lines: string[] = [];
  for (const s of sorted) {
    const active = s.incidents_list.filter(
      (i) => i.status === "triggered" || i.status === "acknowledged",
    );
    if (active.length === 0) continue;
    lines.push(`**${s.name}** (${active.length} active)`);
    for (const inc of active) {
      lines.push(`- [${inc.status}/${inc.urgency}] ${inc.title} (${inc.created_at})`);
    }
  }
  return lines.length > 0 ? lines.join("\n") : "(no active incidents)";
}

function buildHints(
  sorted: EnrichedBusinessService[],
  incidentMap: Map<string, IncidentRecord[]>,
): string[] {
  const hints: string[] = [
    "Incident statuses: triggered = open and unacknowledged, acknowledged = assigned responder actively working, resolved = closed.",
    "Urgency levels: high = immediately actionable SLA-impacting, low = background or informational.",
    "Business services aggregate one or more technical services for executive-level health reporting.",
    "High Urgency count excludes resolved incidents — it reflects currently active high-urgency pressure only.",
  ];
  const triggeredServiceCount = sorted.filter((s) => s.triggered_count > 0).length;
  if (triggeredServiceCount > 0) {
    hints.push(
      `${triggeredServiceCount} business service(s) have at least one triggered (unacknowledged) incident requiring immediate attention.`,
    );
  }
  const totalHighUrgencyCount = sorted.reduce((sum, s) => sum + s.high_urgency_count, 0);
  if (totalHighUrgencyCount > 0) {
    hints.push(
      `${totalHighUrgencyCount} high-urgency active incident(s) across all business services — escalation may be required.`,
    );
  }
  const unassigned = incidentMap.get("__unassigned") ?? [];
  if (unassigned.length > 0) {
    hints.push(
      `${unassigned.length} incident(s) not associated with any business service — consider mapping them for complete executive coverage.`,
    );
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const businessServiceWeeklyBriefingHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<PagerDutyClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as BusinessServiceWeeklyBriefingParams;

  // ── Step 1: Fetch data (Tier B — parallel, both CRITICAL) ───
  const [bizResult, incResult] = await Promise.allSettled([
    fetchAllBusinessServices(ctx),
    fetchAllIncidents(ctx, params),
  ]);

  if (bizResult.status === "rejected") throw noDataError("BusinessService", "/business_services");
  if (incResult.status === "rejected") throw noDataError("Incident", "/incidents");

  const businessServices = bizResult.value;
  const incidents = incResult.value;

  if (businessServices.length === 0) {
    throw noDataError("BusinessService", "business services list");
  }

  // ── Step 2: Transform ──────────────────────────────────────
  // t3: GROUP incidents by business service ID
  const incidentsByBusinessServiceId = groupIncidentsByBusinessService(incidents);

  // t4: LEFT JOIN + compute counts
  const enrichedBusinessServices: EnrichedBusinessService[] = businessServices.map((bs) =>
    enrichBusinessService(bs, incidentsByBusinessServiceId.get(bs.id) ?? []),
  );

  // t5: SORT — triggered DESC, acknowledged DESC, name ASC
  const sortedBusinessServices = [...enrichedBusinessServices].sort((a, b) => {
    if (b.triggered_count !== a.triggered_count) return b.triggered_count - a.triggered_count;
    if (b.acknowledged_count !== a.acknowledged_count) return b.acknowledged_count - a.acknowledged_count;
    return a.name.localeCompare(b.name);
  });

  // ── Step 3: Format output ───────────────────────────────────
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const totalServices = sortedBusinessServices.length;
  const totalIncidents = incidents.length;
  const sinceDisplay = params.since ?? new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const untilDisplay = params.until ?? new Date().toISOString();

  const contextLine = `Showing ${totalServices} business services with ${totalIncidents} incidents from ${sinceDisplay} to ${untilDisplay}`;
  const serviceTable = buildServiceTable(sortedBusinessServices, maxResults);
  const activeList = buildActiveIncidentsList(sortedBusinessServices.slice(0, maxResults));

  const content = [
    contextLine,
    "",
    "## Business Service Health Overview",
    serviceTable,
    "",
    "## Active Incidents by Service",
    activeList,
  ].join("\n");

  const { content: trimmed, pagination } = enforceTokenBudget(
    content,
    budget,
    totalServices,
    Math.min(totalServices, maxResults),
    0,
  );

  // ── Step 4: Hints ──────────────────────────────────────────
  const hints = buildHints(sortedBusinessServices, incidentsByBusinessServiceId);

  return { content: trimmed, hints, pagination };
};

void BusinessServiceWeeklyBriefingInput;
