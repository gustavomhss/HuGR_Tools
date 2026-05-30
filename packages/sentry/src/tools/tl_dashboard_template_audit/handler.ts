import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { DashboardTemplateAuditInput } from "./schema.js";
import { validateRequiredString } from "../../adapter/sentry-errors.js";
import type { DashboardTemplateAuditParams } from "./types.js";
import type {
  DashboardListItem,
  DashboardDetail,
  ProjectItem,
  DiscoverQueryItem,
  MatchedDashboard,
  ExtractedWidget,
  ExtractedTemplateDetail,
  ProjectRegistry,
  RelatedQuery,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/sentry-output.js";
import { noDataError } from "../../adapter/sentry-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchDashboards(
  ctx: ToolContext<SentryClient>,
  org: string,
): Promise<DashboardListItem[]> {
  return ctx.provider.get<DashboardListItem[]>(
    `/organizations/${org}/dashboards/`,
  );
}

async function fetchDashboardDetail(
  ctx: ToolContext<SentryClient>,
  org: string,
  dashboardId: string,
): Promise<DashboardDetail> {
  return ctx.provider.get<DashboardDetail>(
    `/organizations/${org}/dashboards/${dashboardId}/`,
  );
}

async function fetchProjects(
  ctx: ToolContext<SentryClient>,
  org: string,
): Promise<ProjectItem[]> {
  return ctx.provider.get<ProjectItem[]>(
    `/organizations/${org}/projects/`,
  );
}

async function fetchDiscoverQueries(
  ctx: ToolContext<SentryClient>,
  org: string,
): Promise<DiscoverQueryItem[]> {
  return ctx.provider.get<DiscoverQueryItem[]>(
    `/organizations/${org}/discover/saved/`,
  );
}

// ─── Derive helpers ───────────────────────────────────────────────

function deriveTargetDashboardId(
  dashboards: DashboardListItem[],
  params: DashboardTemplateAuditParams,
): string {
  if (params.dashboard_id) return params.dashboard_id;
  if (params.template_name_filter) {
    const filter = params.template_name_filter.toLowerCase();
    const match = dashboards.find((d) => d.title.toLowerCase().includes(filter));
    return match?.id ?? (dashboards[0]?.id ?? "");
  }
  return dashboards[0]?.id ?? "";
}

function computeMatchedDashboards(
  dashboards: DashboardListItem[],
  filter: string | undefined,
): MatchedDashboard[] {
  let items = dashboards;
  if (filter && filter.length > 0) {
    const lf = filter.toLowerCase();
    const filtered = dashboards.filter((d) => d.title.toLowerCase().includes(lf));
    if (filtered.length > 0) items = filtered;
  }
  return [...items]
    .sort((a, b) => b.dateCreated.localeCompare(a.dateCreated))
    .slice(0, 10)
    .map((d) => ({
      id: d.id,
      title: d.title,
      dateCreated: d.dateCreated,
      createdBy: d.createdBy?.name ?? "unknown",
    }));
}

function extractTemplateDetail(detail: DashboardDetail): ExtractedTemplateDetail {
  const widgets: ExtractedWidget[] = (detail.widgets ?? []).map((w) => ({
    title: w.title ?? "",
    displayType: w.displayType ?? "",
    interval: w.interval ?? "none",
    queryCount: (w.queries ?? []).length,
    queries: (w.queries ?? []).map((q) => ({
      name: q.name ?? "",
      fields: q.fields ?? [],
      aggregates: q.aggregates ?? [],
      columns: q.columns ?? [],
      conditions: q.conditions ?? "",
      orderby: q.orderby ?? "",
    })),
  }));
  return {
    template_meta: {
      id: detail.id,
      title: detail.title,
      dateCreated: detail.dateCreated,
      createdBy: detail.createdBy?.name ?? "unknown",
    },
    widgets,
    widgetCount: widgets.length,
  };
}

function buildProjectRegistry(
  projects: ProjectItem[],
  filter: string | undefined,
): ProjectRegistry {
  const projectMap = new Map(
    projects.map((p) => [
      String(p.id),
      { name: p.name, slug: p.slug, platform: p.platform ?? "unknown" },
    ]),
  );
  let filtered = projects;
  if (filter && filter.length > 0) {
    const lf = filter.toLowerCase();
    filtered = projects.filter(
      (p) =>
        p.name.toLowerCase().includes(lf) ||
        p.slug.toLowerCase().includes(lf),
    );
  }
  return {
    projectMap,
    filtered_projects: [...filtered]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((p) => ({
        id: p.id,
        name: p.name,
        slug: p.slug,
        platform: p.platform ?? "unknown",
        status: p.status,
      })),
  };
}

function filterDiscoverQueries(
  queries: DiscoverQueryItem[],
  filter: string | undefined,
  projectMap: Map<string, { name: string; slug: string; platform: string }>,
): RelatedQuery[] {
  let items = queries;
  if (filter && filter.length > 0) {
    const lf = filter.toLowerCase();
    items = queries.filter((q) => q.name.toLowerCase().includes(lf));
  }
  return [...items]
    .sort((a, b) => b.dateCreated.localeCompare(a.dateCreated))
    .slice(0, 10)
    .map((q) => ({
      id: q.id,
      name: q.name,
      query: q.query,
      fields: q.fields,
      resolvedProjects: (q.projects ?? []).map(
        (id) => projectMap.get(String(id))?.name ?? String(id),
      ),
    }));
}

// ─── Output helpers ───────────────────────────────────────────────

function buildWidgetRows(widgets: ExtractedWidget[]): Record<string, string>[] {
  const rows: Record<string, string>[] = [];
  for (const w of widgets) {
    if (w.queries.length === 0) {
      rows.push({
        "Widget Title": w.title,
        "Display Type": w.displayType,
        "Interval": w.interval,
        "Fields": "",
        "Aggregates": "",
        "Conditions": "",
        "Order By": "",
      });
    } else {
      for (const q of w.queries) {
        rows.push({
          "Widget Title": w.title,
          "Display Type": w.displayType,
          "Interval": w.interval,
          "Fields": q.fields.join(", "),
          "Aggregates": q.aggregates.join(", "),
          "Conditions": q.conditions,
          "Order By": q.orderby,
        });
      }
    }
  }
  return rows;
}

function formatAuditContent(
  templateTitle: string,
  widgetCount: number,
  relatedQueryCount: number,
  projectCount: number,
  candidateDashboards: MatchedDashboard[],
  shownWidgets: ExtractedWidget[],
  relatedQueries: RelatedQuery[],
  availableProjects: Array<{ name: string; slug: string; platform: string; status: string; id: string }>,
  templateMeta: ExtractedTemplateDetail["template_meta"],
): string {
  const contextLine = `Auditing template '${templateTitle}' — ${widgetCount} widgets, ${relatedQueryCount} related Discover queries, ${projectCount} available projects`;

  const overviewKV = [
    `ID: ${templateMeta.id}`,
    `Title: ${templateMeta.title}`,
    `Created By: ${templateMeta.createdBy}`,
    `Date Created: ${templateMeta.dateCreated}`,
    `Total Widgets: ${widgetCount}`,
  ].join("\n");

  const candidateRows: Record<string, string>[] = candidateDashboards.map((d) => ({
    "Title": d.title,
    "Dashboard ID": d.id,
    "Created By": d.createdBy,
    "Date Created": d.dateCreated,
  }));

  const widgetRows = buildWidgetRows(shownWidgets);

  const discoverRows: Record<string, string>[] = relatedQueries.map((q) => ({
    "Query Name": q.name,
    "Fields": q.fields.join(", "),
    "Conditions": q.query,
    "Projects": q.resolvedProjects.join(", "),
  }));

  const projectRows: Record<string, string>[] = availableProjects.map((p) => ({
    "Project Name": p.name,
    "Slug": p.slug,
    "Platform": p.platform,
    "Status": p.status,
  }));

  const sections: string[] = [
    contextLine,
    "",
    "## Template Dashboard Overview",
    overviewKV,
    "",
    "## Candidate Dashboards",
    candidateRows.length > 0
      ? formatCSV(["Title", "Dashboard ID", "Created By", "Date Created"], candidateRows)
      : "(no candidate dashboards)",
    "",
    "## Widget Configurations",
    widgetRows.length > 0
      ? formatCSV(["Widget Title", "Display Type", "Interval", "Fields", "Aggregates", "Conditions", "Order By"], widgetRows)
      : "(no widgets configured)",
    "",
    "## Related Discover Queries",
    discoverRows.length > 0
      ? formatCSV(["Query Name", "Fields", "Conditions", "Projects"], discoverRows)
      : "(no related Discover queries)",
    "",
    "## Available Projects",
    projectRows.length > 0
      ? formatCSV(["Project Name", "Slug", "Platform", "Status"], projectRows)
      : "(no projects available)",
  ];

  return sections.join("\n");
}

// ─── Handler ──────────────────────────────────────────────────────

export const dashboardTemplateAuditHandler = async (
  rawParams: DashboardTemplateAuditParams,
  ctx: ToolContext<SentryClient>,
): Promise<ToolResult & { pagination?: unknown }> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "organization_slug");
  const params = rawParams as unknown as DashboardTemplateAuditParams;

  // Step 1: Fetch c1 — CRITICAL
  const dashboards = await fetchDashboards(ctx, params.organization_slug);
  if (!dashboards || dashboards.length === 0) {
    throw noDataError("Dashboard", `organization ${params.organization_slug}`);
  }

  // Derive targetDashboardId for c2
  const targetDashboardId = deriveTargetDashboardId(dashboards, params);

  // Step 2: Fetch c2 + c3 + c4 in parallel
  const [r2, r3, r4] = await Promise.allSettled([
    fetchDashboardDetail(ctx, params.organization_slug, targetDashboardId),
    fetchProjects(ctx, params.organization_slug),
    fetchDiscoverQueries(ctx, params.organization_slug),
  ]);

  // c2 is CRITICAL — raise on failure
  if (r2.status === "rejected") throw r2.reason as Error;
  const dashboardDetail = r2.value;

  // c3, c4 degrade gracefully
  const projects = r3.status === "fulfilled" ? r3.value : [];
  const discoverQueries = r4.status === "fulfilled" ? r4.value : [];
  const degraded: string[] = [];
  if (r3.status === "rejected") degraded.push("Projects");
  if (r4.status === "rejected") degraded.push("DiscoverQueries");

  // Step 3: Transform
  const candidateDashboards = computeMatchedDashboards(dashboards, params.template_name_filter);
  const templateDetail = extractTemplateDetail(dashboardDetail);
  const projectRegistry = buildProjectRegistry(projects, params.project_filter);
  const relatedQueries = filterDiscoverQueries(
    discoverQueries,
    params.template_name_filter,
    projectRegistry.projectMap,
  );

  const auditReport = {
    template_meta: templateDetail.template_meta,
    widgetCount: templateDetail.widgetCount,
    widgets: templateDetail.widgets,
    relatedDiscoverQueries: relatedQueries,
    relatedQueryCount: relatedQueries.length,
    availableProjects: projectRegistry.filtered_projects,
    projectCount: projectRegistry.filtered_projects.length,
    candidateDashboards,
  };

  // Step 4: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = auditReport.widgetCount;
  const shownWidgets = auditReport.widgets.slice(0, maxResults);

  const content = formatAuditContent(
    auditReport.template_meta.title,
    auditReport.widgetCount,
    auditReport.relatedQueryCount,
    auditReport.projectCount,
    auditReport.candidateDashboards,
    shownWidgets,
    auditReport.relatedDiscoverQueries,
    auditReport.availableProjects,
    auditReport.template_meta,
  );

  const { content: trimmed, pagination } = enforceTokenBudget(
    content,
    budget,
    total,
    shownWidgets.length,
    0,
  );

  // Step 5: Hints
  const hints: string[] = [
    "Dashboard widget displayType values include: 'line', 'area', 'bar', 'table', 'big_number', 'world_map', 'top_n'. Each type renders differently in the dashboard builder.",
    "Widget queries[*].aggregates use Discover aggregation syntax, e.g., 'count()', 'avg(transaction.duration)', 'p95(transaction.duration)'. Copy these exactly when replicating a template widget.",
    "Widget queries[*].conditions use Sentry search syntax with field:value pairs, e.g., 'event.type:transaction !has:browser.name'. These are passed verbatim to the new dashboard widget.",
  ];
  if (auditReport.candidateDashboards.length === 0 && params.template_name_filter) {
    hints.push(
      `No dashboards matched the filter '${params.template_name_filter}'. Showing all available dashboards — refine your filter or provide a dashboard_id directly.`,
    );
  }
  if (auditReport.widgetCount === 0) {
    hints.push(
      `Template dashboard '${auditReport.template_meta.title}' has no widgets configured. Choose a different template or build widgets from scratch.`,
    );
  }
  if (auditReport.relatedQueryCount > 0) {
    hints.push(
      `${auditReport.relatedQueryCount} saved Discover queries matched your filter. These can be imported directly into your new dashboard as widget data sources.`,
    );
  }
  if (auditReport.widgets.some((w) => w.queryCount > 1)) {
    hints.push(
      "One or more template widgets contain multiple query series (multi-series charts). Each query entry under queries[] must be replicated as a separate series in the new widget.",
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};

void DashboardTemplateAuditInput;
