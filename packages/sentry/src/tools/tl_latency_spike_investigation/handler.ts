import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { LatencySpikeInvestigationInput } from "./schema.js";
import type { LatencySpikeInvestigationParams } from "./types.js";
import type {
  DashboardResponse,
  DashboardContext,
  DashboardWidget,
  ProjectResult,
  DiscoverQueryResult,
  DiscoverQueryDetail,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/sentry-output.js";
import { noDataError, validateRequiredString } from "../../adapter/sentry-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchDashboard(
  ctx: ToolContext<SentryClient>,
  params: { organization_slug: string; dashboard_id: string },
): Promise<DashboardResponse> {
  return ctx.provider.get<DashboardResponse>(
    `/organizations/${params.organization_slug}/dashboards/${params.dashboard_id}/`,
  );
}

async function fetchProjects(
  ctx: ToolContext<SentryClient>,
  params: { organization_slug: string },
): Promise<ProjectResult[]> {
  return ctx.provider.get<ProjectResult[]>(
    `/organizations/${params.organization_slug}/projects/`,
  );
}

async function fetchDiscoverQueries(
  ctx: ToolContext<SentryClient>,
  params: { organization_slug: string; query_keywords?: string },
): Promise<DiscoverQueryResult[]> {
  const queryParams: Record<string, string> = {};
  if (params.query_keywords) queryParams["query"] = params.query_keywords;
  return ctx.provider.get<DiscoverQueryResult[]>(
    `/organizations/${params.organization_slug}/discover/saved/`,
    queryParams,
  );
}

async function fetchDiscoverQuery(
  ctx: ToolContext<SentryClient>,
  params: { organization_slug: string },
  queryId: string,
): Promise<DiscoverQueryDetail> {
  return ctx.provider.get<DiscoverQueryDetail>(
    `/organizations/${params.organization_slug}/discover/saved/${queryId}/`,
  );
}

// ─── Transform helpers ───────────────────────────────────────────

function extractDashboardContext(dashboard: DashboardResponse): DashboardContext {
  const widgets = dashboard.widgets.filter(w => w.queries && w.queries.length > 0);
  return {
    id: dashboard.id,
    title: dashboard.title,
    dateCreated: dashboard.dateCreated,
    createdBy: dashboard.createdBy?.name ?? "Unknown",
    widgets,
  };
}

function extractWidgetProjectIds(widgets: DashboardWidget[]): string[] {
  const slugs = new Set<string>();
  for (const widget of widgets) {
    for (const q of widget.queries) {
      for (const match of q.conditions.matchAll(/project:([\w.-]+)/g)) {
        if (match[1]) slugs.add(match[1]);
      }
    }
  }
  return Array.from(slugs);
}

function filterAffectedProjects(
  projects: ProjectResult[],
  widgetProjectIds: string[],
): ProjectResult[] {
  if (widgetProjectIds.length === 0) return projects;
  const filtered = projects.filter(
    p => widgetProjectIds.includes(p.slug) || widgetProjectIds.includes(p.id),
  );
  return filtered.length === 0 ? projects : filtered;
}

function filterRelevantQueries(
  queries: DiscoverQueryResult[],
  affectedProjectIds: number[],
): DiscoverQueryResult[] {
  if (queries.length === 0) return [];
  const filtered = queries.filter(q => q.projects.some(pid => affectedProjectIds.includes(pid)));
  const result = filtered.length === 0 ? queries : filtered;
  return result.sort((a, b) => b.dateUpdated.localeCompare(a.dateUpdated)).slice(0, 5);
}

// ─── Format helpers ──────────────────────────────────────────────

function formatDashboardOverview(ctx: DashboardContext): string {
  return [
    `## Dashboard Overview`,
    `Dashboard ID: ${ctx.id}`,
    `Title: ${ctx.title}`,
    `Created: ${ctx.dateCreated}`,
    `Created By: ${ctx.createdBy}`,
    `Widgets (with queries): ${ctx.widgets.length}`,
  ].join("\n");
}

function formatAffectedProjectsTable(projects: ProjectResult[], max: number): string {
  const shown = projects.slice(0, max);
  if (shown.length === 0) return `## Affected Projects\n(none)`;
  const headers = ["Name", "Slug", "Platform", "Status"];
  const rows: Record<string, string>[] = shown.map(p => ({
    "Name": p.name,
    "Slug": p.slug,
    "Platform": p.platform,
    "Status": p.status,
  }));
  return `## Affected Projects\n${formatCSV(headers, rows)}`;
}

function formatQueriesTable(queries: DiscoverQueryResult[], max: number): string {
  const shown = queries.slice(0, max);
  if (shown.length === 0) return `## Relevant Discover Queries\n(none)`;
  const headers = ["Name", "Query Filter", "Fields", "Last Updated"];
  const rows: Record<string, string>[] = shown.map(q => ({
    "Name": q.name,
    "Query Filter": q.query,
    "Fields": q.fields.join(", "),
    "Last Updated": q.dateUpdated,
  }));
  return `## Relevant Discover Queries\n${formatCSV(headers, rows)}`;
}

function formatPrimaryQueryKV(
  query: DiscoverQueryDetail | DiscoverQueryResult | null,
): string {
  if (!query) return `## Primary Investigation Query\n(none)`;
  const lines: string[] = [
    `## Primary Investigation Query`,
    `Name: ${query.name}`,
    `Query: ${query.query}`,
    `Fields: ${(query.fields ?? []).join(", ") || "(none)"}`,
    `Group By: ${(query.groupby ?? []).join(", ") || "(none)"}`,
    `Projects: ${(query.projects ?? []).length}`,
    `Last Updated: ${query.dateUpdated}`,
  ];
  if ("orderby" in query && query.orderby) lines.push(`Order By: ${query.orderby}`);
  if ("environment" in query && query.environment?.length) {
    lines.push(`Environment: ${query.environment.join(", ")}`);
  }
  return lines.join("\n");
}

// ─── Handler ─────────────────────────────────────────────────────

export const latencySpikeInvestigationHandler = async (
  rawParams: LatencySpikeInvestigationParams,
  ctx: ToolContext<SentryClient>,
): Promise<ToolResult & { pagination?: unknown }> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "organization_slug");
  validateRequiredString(p, "dashboard_id");
  const params = rawParams as unknown as LatencySpikeInvestigationParams;

  // Step 1: Fetch CRITICAL dashboard (c1)
  const dashboard = await fetchDashboard(ctx, params);
  if (!dashboard) throw noDataError("Dashboard", `dashboard_id ${params.dashboard_id}`);

  // Step 2: t1 extract dashboard context, t2 extract widget project IDs
  const dashCtx = extractDashboardContext(dashboard);
  const widgetProjectIds = extractWidgetProjectIds(dashCtx.widgets);

  // Step 3: Parallel enrichment — c2, c3 (ENRICHMENT, degrade gracefully)
  const [projectsResult, queriesResult] = await Promise.allSettled([
    fetchProjects(ctx, params),
    fetchDiscoverQueries(ctx, params),
  ]);
  const projects = projectsResult.status === "fulfilled" ? projectsResult.value : [];
  const discoverQueries = queriesResult.status === "fulfilled" ? queriesResult.value : [];
  const degraded: string[] = [];
  if (projectsResult.status === "rejected") degraded.push("Project");
  if (queriesResult.status === "rejected") degraded.push("DiscoverQuery");

  // Step 4: t3 join affected projects, t4 filter relevant queries
  const affectedProjects = filterAffectedProjects(projects, widgetProjectIds);
  const affectedProjectIds = affectedProjects.map(p => parseInt(p.id, 10));
  const relevantQueries = filterRelevantQueries(discoverQueries, affectedProjectIds);

  // Step 5: c4 OPTIONAL — enrich primary query (t5)
  let c4Response: DiscoverQueryDetail | null = null;
  if (relevantQueries.length > 0) {
    try {
      c4Response = await fetchDiscoverQuery(ctx, params, relevantQueries[0]!.id);
    } catch {
      c4Response = null;
    }
  }
  let primaryQuery: DiscoverQueryDetail | DiscoverQueryResult | null = null;
  if (relevantQueries.length > 0 && c4Response !== null) {
    primaryQuery = c4Response.id === relevantQueries[0]!.id ? c4Response : relevantQueries[0]!;
  }

  // Step 6: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const contextLine =
    `Investigating spike via dashboard '${dashCtx.title}' — ` +
    `${affectedProjects.length} project(s) identified, ${relevantQueries.length} Discover queries surfaced`;
  const sections = [
    formatDashboardOverview(dashCtx),
    formatAffectedProjectsTable(affectedProjects, maxResults),
    formatQueriesTable(relevantQueries, maxResults),
    formatPrimaryQueryKV(primaryQuery),
  ];
  const content = `${contextLine}\n\n${sections.join("\n\n")}`;
  const total = relevantQueries.length;
  const shown = Math.min(total, maxResults);
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shown, 0);

  // Step 7: Hints
  const hints: string[] = [
    "Sentry Discover aggregations: count(), avg(), p50(), p95(), p99(), failure_rate() — use in fields to quantify latency and error rate",
    "Dashboard widget displayType values: line, area, bar, table, big_number, world_map, top_n",
    "Discover query conditions use Sentry search syntax: field:value pairs, e.g., transaction.duration:>1000 level:error project:my-service",
  ];
  if (dashCtx.widgets.length === 0) {
    hints.push(
      "Dashboard has no widgets with query data. Verify dashboard_id is correct and the dashboard contains performance or error-rate metric widgets.",
    );
  }
  if (affectedProjects.length === 0) {
    hints.push(
      "No projects resolved from the organization. Verify organization_slug is correct and the API token has project:read scope.",
    );
  }
  if (relevantQueries.length === 0) {
    hints.push(
      "No saved Discover queries found for the affected projects. Create a new Discover query in Sentry targeting the affected project slugs to investigate the spike.",
    );
  }
  if (relevantQueries.length > 0 && primaryQuery !== null) {
    hints.push(
      `Primary query '${primaryQuery.name}' targets ${primaryQuery.projects.length} project(s) — open in Sentry Discover for real-time spike exploration.`,
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};

void LatencySpikeInvestigationInput;
