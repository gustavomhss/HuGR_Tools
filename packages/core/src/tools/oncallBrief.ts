// SS-025: Tool 06 — oncall_brief (PRO tier)
// 5 APIs in parallel (Monitors, SLOs, Events, Incidents, Service Catalog)
// All-services aggregation, team filtering via service catalog tags, YAML output

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { OncallBriefParams } from "../manifest.js";
import { formatYAML, enforceTokenBudget, getTokenBudget } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";

// Timeframe string → milliseconds
const TIMEFRAME_MS: Record<string, number> = {
  "4h": 4 * 60 * 60_000,
  "8h": 8 * 60 * 60_000,
  "12h": 12 * 60 * 60_000,
  "24h": 24 * 60 * 60_000,
};

// --- Interfaces ---

interface MonitorEntry {
  name: string;
  status: string;
  since: string;
  service: string;
}

interface SloEntry {
  name: string;
  budget_remaining: string;
  burn_rate: string;
  status: string;
  service: string;
}

interface DeployEntry {
  service: string;
  time: string;
  description: string;
}

interface IncidentEntry {
  title: string;
  severity: string;
  status: string;
}

interface ServiceEntry {
  name: string;
  team: string;
  tags: Record<string, string>;
}

export const oncallBriefHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<DatadogClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as OncallBriefParams;
  const now = Date.now();
  const windowMs = TIMEFRAME_MS[params.timeframe] ?? 8 * 60 * 60_000;
  const from = now - windowMs;
  const detail = (params.detail ?? "concise") as DetailLevel;
  const env = params.environment ?? "production";
  const team = params.team;

  // 5 APIs in parallel via Promise.allSettled
  const [monitorsResult, slosResult, eventsResult, incidentsResult, catalogResult] =
    await Promise.allSettled([
      fetchAlertingMonitors(ctx),
      fetchSLOs(ctx),
      fetchDeployEvents(ctx, env, from, now),
      fetchOpenIncidents(ctx),
      fetchServiceCatalog(ctx),
    ]);

  // Extract results, degrade gracefully
  const monitors = monitorsResult.status === "fulfilled" ? monitorsResult.value : [];
  const slos = slosResult.status === "fulfilled" ? slosResult.value : [];
  const deploys = eventsResult.status === "fulfilled" ? eventsResult.value : [];
  const incidents = incidentsResult.status === "fulfilled" ? incidentsResult.value : [];
  const services = catalogResult.status === "fulfilled" ? catalogResult.value : [];

  // Track degradation
  const degraded: string[] = [];
  if (monitorsResult.status === "rejected") degraded.push("Monitors API unavailable");
  if (slosResult.status === "rejected") degraded.push("SLOs API unavailable");
  if (eventsResult.status === "rejected") degraded.push("Events API unavailable");
  if (incidentsResult.status === "rejected") degraded.push("Incidents API unavailable");
  if (catalogResult.status === "rejected") degraded.push("Service Catalog API unavailable");

  // Filter by team if provided (match via service catalog tags)
  const teamServices = team ? filterServicesByTeam(services, team) : null;
  const teamServiceNames = teamServices
    ? new Set(teamServices.map((s) => s.name.toLowerCase()))
    : null;

  // Apply team filter to all data
  const filteredMonitors = teamServiceNames
    ? monitors.filter((m) => teamServiceNames.has(m.service.toLowerCase()))
    : monitors;

  const filteredSlos = teamServiceNames
    ? slos.filter((s) => teamServiceNames.has(s.service.toLowerCase()))
    : slos;

  const filteredDeploys = teamServiceNames
    ? deploys.filter((d) => teamServiceNames.has(d.service.toLowerCase()))
    : deploys;

  // Categorize monitors
  const criticalMonitors = filteredMonitors.filter(
    (m) => m.status === "ALERT" || m.status === "CRITICAL",
  );
  const warningMonitors = filteredMonitors.filter(
    (m) => m.status === "WARN" || m.status === "WARNING",
  );

  // Categorize SLOs
  const atRiskSlos = filteredSlos.filter((s) => s.status === "AT_RISK");
  const healthySlos = filteredSlos.filter((s) => s.status === "OK");

  // Build YAML data structure
  const yamlData: Record<string, unknown> = {
    period: `last ${params.timeframe}`,
    environment: env,
    team: team ?? "all",
  };

  // alerts_summary section
  const alertsSummary: Record<string, unknown> = {
    critical: criticalMonitors.length,
    warning: warningMonitors.length,
  };

  const alertingMonitors = [...criticalMonitors, ...warningMonitors];
  if (alertingMonitors.length > 0) {
    const monitorList =
      detail === "detailed"
        ? alertingMonitors
        : alertingMonitors.slice(0, 5);
    alertsSummary.monitors = monitorList.map((m) => ({
      name: m.name,
      status: m.status,
      since: m.since,
    }));
  }
  yamlData.alerts_summary = alertsSummary;

  // slo_status section
  const sloSection: Record<string, unknown> = {
    at_risk: atRiskSlos.length,
    healthy: healthySlos.length,
  };

  if (filteredSlos.length > 0) {
    const sloList =
      detail === "detailed"
        ? [...atRiskSlos, ...healthySlos]
        : atRiskSlos.slice(0, 5);
    if (sloList.length > 0) {
      sloSection.slos = sloList.map((s) => ({
        name: s.name,
        budget_remaining: s.budget_remaining,
        burn_rate: s.burn_rate,
      }));
    }
  }
  yamlData.slo_status = sloSection;

  // recent_deploys section
  const deploysSection: Record<string, unknown> = {
    count: filteredDeploys.length,
  };

  if (filteredDeploys.length > 0) {
    const deployList =
      detail === "detailed"
        ? filteredDeploys
        : filteredDeploys.slice(0, 5);
    deploysSection.deploys = deployList.map((d) => ({
      service: d.service,
      time: d.time,
      description: d.description,
    }));
  }
  yamlData.recent_deploys = deploysSection;

  // open_incidents section
  const incidentsSection: Record<string, unknown> = {
    count: incidents.length,
  };

  if (incidents.length > 0) {
    const incidentList =
      detail === "detailed"
        ? incidents
        : incidents.slice(0, 5);
    incidentsSection.incidents = incidentList.map((i) => ({
      title: i.title,
      severity: i.severity,
    }));
  }
  yamlData.open_incidents = incidentsSection;

  // action_needed section — items requiring human attention
  const actionNeeded: string[] = [];

  if (criticalMonitors.length > 0) {
    actionNeeded.push(`${criticalMonitors.length} CRITICAL monitor(s) require attention`);
  }
  if (warningMonitors.length > 0) {
    actionNeeded.push(`${warningMonitors.length} WARNING monitor(s) active`);
  }
  if (atRiskSlos.length > 0) {
    actionNeeded.push(
      `${atRiskSlos.length} SLO(s) at risk of budget exhaustion`,
    );
  }
  if (incidents.length > 0) {
    actionNeeded.push(`${incidents.length} open incident(s)`);
  }
  if (actionNeeded.length === 0) {
    actionNeeded.push("No items require immediate attention");
  }
  yamlData.action_needed = actionNeeded;

  // Format as YAML
  const yamlContent = formatYAML(yamlData);

  // Build hints (factual only — INV-S008)
  const hints: string[] = [];

  hints.push(
    `Period: last ${params.timeframe}, environment: ${env}, team: ${team ?? "all"}`,
  );

  if (criticalMonitors.length > 0) {
    hints.push(`${criticalMonitors.length} CRITICAL monitor(s) alerting`);
  }
  if (atRiskSlos.length > 0) {
    hints.push(
      `${atRiskSlos.length} SLO(s) with budget < 10% remaining`,
    );
  }
  if (filteredDeploys.length > 0) {
    hints.push(`${filteredDeploys.length} deploy(s) in the last ${params.timeframe}`);
  }
  if (incidents.length > 0) {
    hints.push(`${incidents.length} open incident(s)`);
  }
  if (team && teamServiceNames) {
    hints.push(`Filtered to ${teamServiceNames.size} service(s) owned by team "${team}"`);
  }

  // Degradation hints
  for (const d of degraded) {
    hints.push(`Partial data: ${d}`);
  }

  // Total items for pagination: sum of all entries across sections
  const totalItems =
    filteredMonitors.length +
    filteredSlos.length +
    filteredDeploys.length +
    incidents.length;

  const shownItems = totalItems; // YAML shows all (truncated by token budget)

  // Token budget enforcement
  const budget = getTokenBudget(detail, ctx.env);
  const { content, pagination } = enforceTokenBudget(
    yamlContent,
    budget,
    totalItems,
    shownItems,
    0,
  );

  return { content, hints, pagination };
};

// --- Data fetchers ---

async function fetchAlertingMonitors(ctx: ToolContext<DatadogClient>): Promise<MonitorEntry[]> {
  const raw = (await ctx.provider.getMonitors()) as Array<{
    name?: string;
    overall_state?: string;
    modified?: string;
    tags?: string[];
  }>;

  return (Array.isArray(raw) ? raw : [])
    .filter((m) => {
      const state = (m.overall_state ?? "").toUpperCase();
      return state === "ALERT" || state === "WARN" || state === "WARNING" || state === "CRITICAL";
    })
    .map((m) => ({
      name: m.name ?? "unknown",
      status: (m.overall_state ?? "UNKNOWN").toUpperCase(),
      since: formatTimestamp(m.modified),
      service: extractServiceFromTags(m.tags ?? []),
    }));
}

async function fetchSLOs(ctx: ToolContext<DatadogClient>): Promise<SloEntry[]> {
  const raw = (await ctx.provider.getSLOs()) as {
    data?: Array<{
      name?: string;
      tags?: string[];
      thresholds?: Array<{ target?: number }>;
      overall_status?: Array<{
        status?: number;
        error_budget_remaining?: number;
      }>;
    }>;
  };

  return (raw.data ?? []).map((s) => {
    const budgetRemaining = s.overall_status?.[0]?.error_budget_remaining ?? 100;
    const target = s.thresholds?.[0]?.target ?? 99.9;
    const current = s.overall_status?.[0]?.status ?? 0;

    // Burn rate: consumed / elapsed (full window = 100%)
    const consumedPct = 100 - budgetRemaining;
    const burnRate = consumedPct / 100;

    const status = budgetRemaining < 10 ? "AT_RISK" : "OK";
    const service = extractServiceFromNameAndTags(s.name ?? "", s.tags ?? []);

    return {
      name: s.name ?? "unknown",
      budget_remaining: `${budgetRemaining.toFixed(1)}%`,
      burn_rate: `${burnRate.toFixed(1)}x`,
      status,
      service,
    };
  });
}

async function fetchDeployEvents(
  ctx: ToolContext<DatadogClient>,
  env: string,
  from: number,
  to: number,
): Promise<DeployEntry[]> {
  const filter = `env:${env} type:deployment`;
  const raw = (await ctx.provider.searchEvents(filter, from, to)) as {
    events?: Array<{
      date_happened?: number;
      title?: string;
      text?: string;
      tags?: string[];
    }>;
  };

  return (raw.events ?? []).map((e) => {
    const service = extractServiceFromTags(e.tags ?? []);

    return {
      service: service || "unknown",
      time: formatTimestamp(e.date_happened ? new Date(e.date_happened * 1000).toISOString() : undefined),
      description: e.text ?? e.title ?? "deployment",
    };
  });
}

async function fetchOpenIncidents(ctx: ToolContext<DatadogClient>): Promise<IncidentEntry[]> {
  const raw = (await ctx.provider.getIncidents("status:active")) as {
    data?: Array<{
      attributes?: {
        title?: string;
        severity?: string;
        fields?: {
          severity?: { value?: string };
        };
      };
    }>;
  };

  return (raw.data ?? []).map((i) => {
    const attrs = i.attributes ?? {};
    const severity =
      attrs.severity ??
      attrs.fields?.severity?.value ??
      "UNKNOWN";

    return {
      title: attrs.title ?? "Untitled incident",
      severity: severity.toUpperCase(),
      status: "active",
    };
  });
}

async function fetchServiceCatalog(ctx: ToolContext<DatadogClient>): Promise<ServiceEntry[]> {
  const raw = (await ctx.provider.getServiceCatalog()) as {
    data?: Array<{
      attributes?: {
        schema?: {
          "dd-service"?: string;
          team?: string;
          tags?: string[];
        };
      };
    }>;
  };

  return (raw.data ?? []).map((s) => {
    const schema = s.attributes?.schema ?? {};
    const tags = parseTags(schema.tags ?? []);

    return {
      name: schema["dd-service"] ?? "unknown",
      team: schema.team ?? tags["team"] ?? "",
      tags,
    };
  });
}

// --- Team filtering ---

function filterServicesByTeam(
  services: ServiceEntry[],
  team: string,
): ServiceEntry[] {
  const lowerTeam = team.toLowerCase();
  return services.filter((s) => {
    // Match by team field
    if (s.team.toLowerCase() === lowerTeam) return true;
    // Match by team tag
    if (s.tags["team"]?.toLowerCase() === lowerTeam) return true;
    return false;
  });
}

// --- Helpers ---

function formatTimestamp(ts: string | undefined): string {
  if (!ts) return "N/A";
  try {
    const d = new Date(ts);
    return `${d.getUTCHours().toString().padStart(2, "0")}:${d.getUTCMinutes().toString().padStart(2, "0")}`;
  } catch {
    return ts;
  }
}

function extractServiceFromTags(tags: string[]): string {
  const serviceTag = tags.find((t) => t.startsWith("service:"));
  return serviceTag ? serviceTag.slice(8) : "";
}

function extractServiceFromNameAndTags(name: string, tags: string[]): string {
  // Try tags first
  const fromTag = extractServiceFromTags(tags);
  if (fromTag) return fromTag;

  // Infer from SLO name (e.g., "checkout-service availability")
  const parts = name.split(/[\s-]+/);
  if (parts.length >= 2) return parts.slice(0, -1).join("-");

  return name;
}

function parseTags(tags: string[]): Record<string, string> {
  const result: Record<string, string> = {};
  for (const tag of tags) {
    const colonIdx = tag.indexOf(":");
    if (colonIdx > 0) {
      result[tag.slice(0, colonIdx)] = tag.slice(colonIdx + 1);
    }
  }
  return result;
}
