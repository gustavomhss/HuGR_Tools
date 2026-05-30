import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { RouteExposureAuditInput } from "./schema.js";
import type {
  RouteExposureAuditParams,
  ProjectSummary,
  ProjectDetail,
  ProjectRouteItem,
  EnrichedProject,
  ClassifiedRoute,
  AuditSummary,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/vercel-output.js";
import { validateRequiredString } from "../../adapter/vercel-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchProjects(
  ctx: ToolContext<VercelClient>,
  params: RouteExposureAuditParams,
): Promise<{ projects: ProjectSummary[]; pagination: { next: number | null } }> {
  const query: Record<string, string> = { teamId: params.team_id };
  if (params.limit != null) query["limit"] = String(params.limit);
  if (params.project_name_filter) query["search"] = params.project_name_filter;
  return ctx.provider.get<{ projects: ProjectSummary[]; pagination: { next: number | null } }>(
    "/v9/projects",
    query,
  );
}

async function fetchProjectDetail(
  ctx: ToolContext<VercelClient>,
  projectId: string,
  teamId: string,
): Promise<ProjectDetail> {
  return ctx.provider.get<ProjectDetail>(`/v1/projects/${projectId}`, { teamId });
}

async function fetchProjectRoutes(
  ctx: ToolContext<VercelClient>,
  projectId: string,
  teamId: string,
): Promise<ProjectRouteItem[]> {
  const response = await ctx.provider.get<ProjectRouteItem[] | { routes?: ProjectRouteItem[] }>(
    `/v1/projects/${projectId}/routes`,
    { teamId },
  );
  // API returns {routes: [...]} wrapper, not flat array
  if (Array.isArray(response)) return response;
  return (response as { routes?: ProjectRouteItem[] }).routes ?? [];
}

// ─── Compute / Derive helpers ────────────────────────────────────

async function buildEnrichedProjects(
  ctx: ToolContext<VercelClient>,
  projectList: ProjectSummary[],
  teamId: string,
): Promise<EnrichedProject[]> {
  const results = await Promise.allSettled(
    projectList.map(async (project): Promise<EnrichedProject> => {
      const [detailResult, routeResult] = await Promise.allSettled([
        fetchProjectDetail(ctx, project.id, teamId),
        fetchProjectRoutes(ctx, project.id, teamId),
      ]);
      const detail = detailResult.status === "fulfilled" ? detailResult.value : null;
      const routes = routeResult.status === "fulfilled" ? routeResult.value : [];
      return {
        id: project.id,
        name: project.name,
        framework: project.framework ?? null,
        live: project.live,
        latestDeploymentUrl: detail?.latestDeployments?.[0]?.url ?? null,
        routes,
      };
    }),
  );
  return results
    .filter((r): r is PromiseFulfilledResult<EnrichedProject> => r.status === "fulfilled")
    .map(r => r.value);
}

function deriveAuthStatus(headers: Record<string, string> | null | undefined): "AUTH_ENFORCED" | "EXPOSED" {
  const keys = Object.keys(headers ?? {});
  const hasAuth = keys.some(k => /^(authorization|x-auth|x-api-key|x-token)/i.test(k));
  return hasAuth ? "AUTH_ENFORCED" : "EXPOSED";
}

function flattenAndClassifyRoutes(
  enrichedProjects: EnrichedProject[],
  routeTypeFilter: string | null,
): ClassifiedRoute[] {
  const flat = enrichedProjects.flatMap(project =>
    project.routes.map(route => ({
      projectId: project.id,
      projectName: project.name,
      projectFramework: project.framework,
      latestDeploymentUrl: project.latestDeploymentUrl,
      routeId: route.id,
      src: route.src,
      dest: route.dest,
      type: route.type,
      headers: route.headers ?? {},
      methods: route.methods ?? [],
      status: route.status,
      authStatus: deriveAuthStatus(route.headers),
    })),
  );
  return routeTypeFilter ? flat.filter(r => r.type === routeTypeFilter) : flat;
}

function computeAuditSummary(routes: ClassifiedRoute[], totalProjectCount: number): AuditSummary {
  return {
    totalProjectsScanned: totalProjectCount,
    totalRoutesAudited: routes.length,
    exposedRouteCount: routes.filter(r => r.authStatus === "EXPOSED").length,
    authEnforcedRouteCount: routes.filter(r => r.authStatus === "AUTH_ENFORCED").length,
  };
}

function sortRoutes(routes: ClassifiedRoute[]): ClassifiedRoute[] {
  return [...routes].sort((a, b) => {
    if (a.authStatus !== b.authStatus) return a.authStatus === "EXPOSED" ? -1 : 1;
    const nameCmp = a.projectName.localeCompare(b.projectName);
    return nameCmp !== 0 ? nameCmp : a.src.localeCompare(b.src);
  });
}

// ─── Handler ─────────────────────────────────────────────────────

export const routeExposureAuditHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<VercelClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as RouteExposureAuditParams;
  validateRequiredString(params.team_id, "team_id");

  // Step 1: Fetch projects (c1 — CRITICAL)
  const projectsResponse = await fetchProjects(ctx, params);
  const projectList: ProjectSummary[] = projectsResponse.projects ?? [];

  // Step 2: Fan-out c2 + c3 per project in parallel (ENRICHMENT + CRITICAL)
  const enrichedProjects =
    projectList.length > 0
      ? await buildEnrichedProjects(ctx, projectList, params.team_id)
      : [];

  // Step 3: Flatten (t4) + classify (t5)
  const classifiedRoutes = flattenAndClassifyRoutes(
    enrichedProjects,
    params.route_type_filter ?? null,
  );

  // Step 4: Aggregate counts (t6)
  const summary = computeAuditSummary(classifiedRoutes, projectList.length);

  // Step 5: Sort (t7)
  const sortedRoutes = sortRoutes(classifiedRoutes);

  // Decode cursor → offset
  let pageOffset = 0;
  if (params.cursor) {
    try {
      const decoded = JSON.parse(Buffer.from(params.cursor, "base64").toString("utf-8")) as { offset?: number };
      pageOffset = typeof decoded.offset === "number" ? decoded.offset : 0;
    } catch { pageOffset = 0; }
  }

  // Step 6: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = sortedRoutes.length;
  const shown = sortedRoutes.slice(pageOffset, pageOffset + maxResults);

  const contextLine =
    `Audited ${summary.totalRoutesAudited} routes across ${summary.totalProjectsScanned} projects` +
    ` — ${summary.exposedRouteCount} exposed, ${summary.authEnforcedRouteCount} auth-enforced`;

  const summaryKv = [
    `Total Projects Scanned: ${summary.totalProjectsScanned}`,
    `Total Routes Audited: ${summary.totalRoutesAudited}`,
    `Exposed Routes: ${summary.exposedRouteCount}`,
    `Auth-Enforced Routes: ${summary.authEnforcedRouteCount}`,
  ].join("\n");

  const exposedRoutes = shown.filter(r => r.authStatus === "EXPOSED");
  const exposedHeaders = ["Project", "Route Src", "Destination", "Type", "Methods", "HTTP Status"];
  const exposedRows: Record<string, string>[] = exposedRoutes.map(r => ({
    "Project": r.projectName,
    "Route Src": r.src,
    "Destination": r.dest ?? "",
    "Type": r.type,
    "Methods": r.methods.join(", "),
    "HTTP Status": r.status != null ? String(r.status) : "",
  }));

  const authRoutes = shown.filter(r => r.authStatus === "AUTH_ENFORCED");
  const authHeaders = ["Project", "Route Src", "Destination", "Type", "Auth Header Keys"];
  const authRows: Record<string, string>[] = authRoutes.map(r => ({
    "Project": r.projectName,
    "Route Src": r.src,
    "Destination": r.dest ?? "",
    "Type": r.type,
    "Auth Header Keys": Object.keys(r.headers).join(", "),
  }));

  const parts: string[] = [
    contextLine,
    `\n## Audit Summary\n${summaryKv}`,
    ...(exposedRoutes.length > 0
      ? [`\n## Exposed Routes (No Auth Enforcement)\n${formatCSV(exposedHeaders, exposedRows)}`]
      : []),
    ...(authRoutes.length > 0
      ? [`\n## Auth-Enforced Routes\n${formatCSV(authHeaders, authRows)}`]
      : []),
  ];

  const content = parts.join("\n");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shown.length, pageOffset);
  const nextOffset = pageOffset + shown.length;
  const finalPagination = nextOffset < total
    ? { ...pagination, hasMore: true, nextCursor: Buffer.from(JSON.stringify({ offset: nextOffset })).toString("base64") }
    : pagination;

  // Step 7: Hints
  const hints: string[] = [
    "Auth-enforcement is assessed by detecting Authorization, x-auth, x-api-key, or x-token header keys in each route's headers configuration",
    "Exposed routes are not necessarily misconfigured — some public paths are intentionally unauthenticated; review in context before raising findings",
    "Route types: redirect (HTTP 3xx redirect), rewrite (transparent proxy to destination), header (inject request or response headers)",
    "Middleware-based auth (e.g., Next.js middleware.ts) is not detectable via route API and will appear as EXPOSED even when auth is enforced at runtime",
  ];

  if (summary.exposedRouteCount > 0) {
    hints.push(
      `${summary.exposedRouteCount} route(s) found without authentication header enforcement — prioritize review for pen-test remediation`,
    );
  }
  if (summary.exposedRouteCount === 0 && summary.totalRoutesAudited > 0) {
    hints.push(`All ${summary.totalRoutesAudited} audited routes have authentication headers configured`);
  }
  if (summary.totalProjectsScanned === 0) {
    hints.push("No projects found in scope — verify team_id is correct and the API token has team access");
  }
  if (summary.totalRoutesAudited === 0 && summary.totalProjectsScanned > 0) {
    hints.push(
      "Projects found but no routes configured — projects may use framework-level or vercel.json routing instead of the Vercel Routes API",
    );
  }

  return { content: trimmed, hints, pagination: finalPagination };
};

void RouteExposureAuditInput;
