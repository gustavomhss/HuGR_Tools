import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { RouteConfigInspectorInput } from "./schema.js";
import type {
  RouteConfigInspectorParams,
  ProjectResponse,
  ProjectMeta,
  ProjectRoute,
  RouteDetail,
  RoutesByType,
  DiagnosticFlags,
  EnrichedRoute,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/vercel-output.js";
import { noDataError, validateRequiredString } from "../../adapter/vercel-errors.js";

// ─── Constants ───────────────────────────────────────────────────

const VALID_REDIRECT_CODES = [301, 302, 307, 308];

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchProject(
  ctx: ToolContext<VercelClient>,
  params: { project_id: string; team_id?: string },
): Promise<ProjectResponse> {
  const qp: Record<string, string> = {};
  if (params.team_id) qp["teamId"] = params.team_id;
  return ctx.provider.get<ProjectResponse>(`/v1/projects/${params.project_id}`, qp);
}

async function fetchProjectRoutes(
  ctx: ToolContext<VercelClient>,
  params: { projectId: string; team_id?: string },
): Promise<unknown> {
  const qp: Record<string, string> = {};
  if (params.team_id) qp["teamId"] = params.team_id;
  return ctx.provider.get<unknown>(`/v1/projects/${params.projectId}/routes`, qp);
}

async function fetchProjectRoute(
  ctx: ToolContext<VercelClient>,
  params: { projectId: string; routeId: string; team_id?: string },
): Promise<RouteDetail> {
  const qp: Record<string, string> = {};
  if (params.team_id) qp["teamId"] = params.team_id;
  return ctx.provider.get<RouteDetail>(
    `/v1/projects/${params.projectId}/routes/${params.routeId}`,
    qp,
  );
}

// ─── Transformation helpers ──────────────────────────────────────

function extractProjectMeta(p: ProjectResponse): ProjectMeta {
  return {
    id: p.id,
    name: p.name,
    framework: p.framework,
    live: p.live,
    createdAt: new Date(p.createdAt).toISOString(),
  };
}

function extractRoutes(raw: unknown): ProjectRoute[] {
  if (Array.isArray(raw)) return raw as unknown as ProjectRoute[];
  const obj = raw as Record<string, unknown>;
  if (Array.isArray(obj["routes"])) return obj["routes"] as unknown as ProjectRoute[];
  return [];
}

function groupRoutesByType(routes: ProjectRoute[]): RoutesByType {
  const groups: RoutesByType = { redirect: [], rewrite: [], header: [], none: [], other: [] };
  for (const route of routes) {
    const t = route.type ?? "other";
    if (t === "redirect" || t === "rewrite" || t === "header" || t === "none") {
      groups[t].push(route);
    } else {
      groups.other.push(route);
    }
  }
  return groups;
}

function isCircular(r: ProjectRoute): boolean {
  return (
    r.type === "redirect" &&
    r.dest !== null && r.dest !== "" &&
    r.src !== null && r.src.length >= 3 &&
    r.dest.includes(r.src)
  );
}

function isMissingDest(r: ProjectRoute): boolean {
  return r.type === "redirect" && !r.dest;
}

function isInvalidStatus(r: ProjectRoute): boolean {
  return (
    r.type === "redirect" &&
    r.status !== null &&
    !VALID_REDIRECT_CODES.includes(r.status)
  );
}

function computeDiagnosticFlags(routes: ProjectRoute[]): DiagnosticFlags {
  const flaggedSet = new Set<string>();
  let circularCount = 0;
  let missingDestCount = 0;
  let invalidStatusCount = 0;
  for (const route of routes) {
    if (isCircular(route)) { circularCount++; if (route.id) flaggedSet.add(route.id); }
    if (isMissingDest(route)) { missingDestCount++; if (route.id) flaggedSet.add(route.id); }
    if (isInvalidStatus(route)) { invalidStatusCount++; if (route.id) flaggedSet.add(route.id); }
  }
  return { circularCount, missingDestCount, invalidStatusCount, flaggedRouteIds: Array.from(flaggedSet) };
}

function enrichRoutes(
  routes: ProjectRoute[],
  routeDetail: RouteDetail | null,
  flags: DiagnosticFlags,
): EnrichedRoute[] {
  let base: ProjectRoute[] = [...routes];
  if (routeDetail !== null) {
    const idx = base.findIndex(r => r.id === routeDetail.id);
    if (idx >= 0) { base[idx] = routeDetail as unknown as ProjectRoute; }
    else { base = [routeDetail as unknown as ProjectRoute, ...base]; }
  }
  const flaggedSet = new Set(flags.flaggedRouteIds);
  return base.map((route): EnrichedRoute => {
    const routeFlags: string[] = [];
    if (route.id && flaggedSet.has(route.id)) {
      if (isCircular(route)) routeFlags.push("CIRCULAR_REDIRECT");
      if (isMissingDest(route)) routeFlags.push("MISSING_DEST");
      if (isInvalidStatus(route)) routeFlags.push("INVALID_STATUS");
    }
    const detail = route as unknown as RouteDetail;
    return {
      id: route.id,
      projectId: route.projectId,
      src: route.src,
      dest: route.dest,
      type: route.type,
      status: route.status,
      headers: route.headers,
      methods: route.methods,
      has: detail.has ?? null,
      missing: detail.missing ?? null,
      flags: routeFlags,
    };
  });
}

// ─── Format helpers ───────────────────────────────────────────────

function formatProjectOverview(meta: ProjectMeta): string {
  return [
    "## Project Overview",
    `Name: ${meta.name}`,
    `ID: ${meta.id}`,
    `Framework: ${meta.framework ?? "—"}`,
    `Live: ${meta.live ? "Yes" : "No"}`,
    `Created At: ${meta.createdAt}`,
  ].join("\n");
}

function formatRouteDetail(route: EnrichedRoute): string {
  return [
    "## Route Detail",
    `ID: ${route.id}`,
    `Type: ${route.type ?? "—"}`,
    `Source: ${route.src ?? "—"}`,
    `Destination: ${route.dest ?? "—"}`,
    `Status Code: ${route.status != null ? String(route.status) : "—"}`,
    `Methods: ${route.methods && route.methods.length > 0 ? route.methods.join(", ") : "—"}`,
    `Flags: ${route.flags.length > 0 ? route.flags.join(", ") : "none"}`,
  ].join("\n");
}

// ─── Handler ─────────────────────────────────────────────────────

export const routeConfigInspectorHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<VercelClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as RouteConfigInspectorParams;
  validateRequiredString(params.project_id, "project_id");

  // Step 1: Fetch project (c1 — CRITICAL, sequential)
  const project = await fetchProject(ctx, params);
  const projectMeta = extractProjectMeta(project);

  // Step 2: Fetch routes (c2) + optional route detail (c3) in parallel
  const detailPromise: Promise<RouteDetail | null> = params.route_id != null
    ? fetchProjectRoute(ctx, { projectId: project.id, routeId: params.route_id, team_id: params.team_id })
    : Promise.resolve(null);

  const [routesResult, detailResult] = await Promise.allSettled([
    fetchProjectRoutes(ctx, { projectId: project.id, team_id: params.team_id }),
    detailPromise,
  ]);

  if (routesResult.status === "rejected") {
    throw noDataError("ProjectRoute", `project ${params.project_id}`);
  }

  const rawRoutes = routesResult.value;
  const routeDetail = detailResult.status === "fulfilled" ? detailResult.value : null;

  // Step 3: Transform (t2 → t3 → t4 → t5)
  const routes = extractRoutes(rawRoutes);
  const routesByType = groupRoutesByType(routes);
  const diagnosticFlags = computeDiagnosticFlags(routes);
  const enrichedRoutes = enrichRoutes(routes, routeDetail, diagnosticFlags);

  // Step 4: Format output
  const budget = getTokenBudget("detailed", ctx.env);
  const maxResults = getMaxResults("detailed");
  const total = enrichedRoutes.length;
  const shownRoutes = enrichedRoutes.slice(0, maxResults);

  const contextLine = `Showing ${total} route rules for project ${projectMeta.name}`;
  const overviewSection = formatProjectOverview(projectMeta);

  const flaggedSet = new Set(diagnosticFlags.flaggedRouteIds);
  const typeOrder = ["redirect", "rewrite", "header", "none", "other"] as const;
  const summaryHeaders = ["Type", "Count", "Issues"];
  const summaryRows: Record<string, string>[] = typeOrder.map(t => ({
    "Type": t,
    "Count": String(routesByType[t].length),
    "Issues": String(routesByType[t].filter(r => r.id && flaggedSet.has(r.id)).length),
  }));

  const rulesHeaders = ["ID", "Type", "Source (src)", "Destination (dest)", "Status Code", "Flags"];
  const rulesRows: Record<string, string>[] = shownRoutes.map(r => ({
    "ID": r.id ?? "",
    "Type": r.type ?? "",
    "Source (src)": r.src ?? "",
    "Destination (dest)": r.dest ?? "",
    "Status Code": r.status != null ? String(r.status) : "",
    "Flags": r.flags.join(", "),
  }));

  const detailRoute = (params.route_id != null && routeDetail !== null)
    ? (enrichedRoutes.find(r => r.id === params.route_id) ?? null)
    : null;

  const sections = [
    contextLine,
    overviewSection,
    `## Route Summary\n${formatCSV(summaryHeaders, summaryRows)}`,
    `## Route Rules\n${formatCSV(rulesHeaders, rulesRows)}`,
    detailRoute ? formatRouteDetail(detailRoute) : "",
  ].filter(Boolean).join("\n\n");

  const { content: trimmed, pagination } = enforceTokenBudget(
    sections, budget, total, shownRoutes.length, 0,
  );

  // Step 5: Hints
  const hints: string[] = [
    "Route types: redirect (HTTP redirect to a new URL), rewrite (proxy request without changing client URL), header (add or override response headers), none (passthrough with no transformation)",
    "Valid redirect status codes: 301 (Moved Permanently), 302 (Found/Temporary), 307 (Temporary Redirect), 308 (Permanent Redirect)",
    "Common misconfiguration: circular redirect occurs when dest path matches or contains the src pattern of the same route, causing infinite redirect loops",
  ];
  if (diagnosticFlags.circularCount > 0) {
    hints.push(`${diagnosticFlags.circularCount} potential circular redirect(s) detected — dest pattern contains the src pattern of the same route, which will cause an infinite redirect loop`);
  }
  if (diagnosticFlags.missingDestCount > 0) {
    hints.push(`${diagnosticFlags.missingDestCount} redirect route(s) have no destination (dest) defined — requests matching these routes will fail with a redirect to an empty URL`);
  }
  if (diagnosticFlags.invalidStatusCount > 0) {
    hints.push(`${diagnosticFlags.invalidStatusCount} redirect route(s) use a non-standard HTTP status code — expected one of 301, 302, 307, or 308`);
  }
  if (routes.length === 0) {
    hints.push("No routes configured for this project — routing rules may be defined in vercel.json or via framework-level configuration (e.g. next.config.js redirects/rewrites)");
  }

  return { content: trimmed, hints, pagination };
};

void RouteConfigInspectorInput;
