import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { IncidentHealthSnapshotInput } from "./schema.js";
import type { IncidentHealthSnapshotParams } from "./types.js";
import type {
  StatusDashboard,
  StatusDashboardResponse,
  ServiceImpact,
  ServiceImpactsResponse,
  BusinessService,
  BusinessServicesResponse,
  ServiceDependenciesResponse,
  AnnotatedBizService,
  BizServiceWithDeps,
  DependencyEntry,
  ModeResult,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/pagerduty-output.js";
import { noDataError, validateRequiredString } from "../../adapter/pagerduty-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchStatusDashboard(
  ctx: ToolContext<PagerDutyClient>,
  dashboardId: string,
): Promise<StatusDashboardResponse> {
  return ctx.provider.get<StatusDashboardResponse>(`/status_dashboards/${dashboardId}`);
}

async function fetchServiceImpacts(
  ctx: ToolContext<PagerDutyClient>,
  dashboardId: string,
  limit: number,
): Promise<ServiceImpactsResponse> {
  return ctx.provider.get<ServiceImpactsResponse>(
    `/status_dashboards/${dashboardId}/service_impacts`,
    { limit: String(limit) },
  );
}

async function fetchBusinessServiceImpacts(ctx: ToolContext<PagerDutyClient>): Promise<BusinessServicesResponse> {
  return ctx.provider.get<BusinessServicesResponse>("/business_services/impacts");
}

async function fetchServiceDependencies(
  ctx: ToolContext<PagerDutyClient>,
  bizServiceId: string,
): Promise<ServiceDependenciesResponse> {
  return ctx.provider.get<ServiceDependenciesResponse>(
    `/service_dependencies/business_services/${bizServiceId}`,
  );
}

// ─── Transform helpers ────────────────────────────────────────────

function buildAnnotatedBizServices(
  impactedBizServices: BusinessService[],
  serviceImpacts: ServiceImpact[],
): AnnotatedBizService[] {
  return impactedBizServices.map((biz) => {
    const match = serviceImpacts.find((s) => s.id === biz.id && s.type === "business_service");
    return {
      id: biz.id,
      name: biz.name,
      description: biz.description,
      point_of_contact: biz.point_of_contact,
      team_id: biz.team.id,
      status: biz.status,
      status_score: match ? (match.additional_fields?.status_score ?? null) : null,
    };
  });
}

async function buildDependenciesMap(
  ctx: ToolContext<PagerDutyClient>,
  bizServices: AnnotatedBizService[],
): Promise<Map<string, DependencyEntry[]>> {
  const map = new Map<string, DependencyEntry[]>();
  if (bizServices.length === 0) return map;
  const capped = bizServices.slice(0, 10);
  const results = await Promise.allSettled(
    capped.map((biz) => fetchServiceDependencies(ctx, biz.id)),
  );
  capped.forEach((biz, i) => {
    const r = results[i];
    if (r && r.status === "fulfilled") {
      const rels = r.value.relationships ?? [];
      map.set(
        biz.id,
        rels.map((rel) => ({
          supporting_service_id: rel.supporting_service.id,
          supporting_service_name: rel.supporting_service.summary,
          supporting_service_type: rel.supporting_service.type,
          dependent_service_id: rel.dependent_service.id,
        })),
      );
    } else {
      map.set(biz.id, []);
    }
  });
  return map;
}

// ─── Compute helpers ──────────────────────────────────────────────

function computeModeResult(
  mode: string,
  annotatedBizServices: AnnotatedBizService[],
  serviceImpacts: ServiceImpact[],
): ModeResult {
  if (mode === "RECOVERY_VERIFICATION") {
    const recovered = serviceImpacts.filter((s) => s.status === "active");
    const stillImpacted = serviceImpacts.filter((s) => s.status !== "active");
    const recoveryPct = Math.round(
      (recovered.length / Math.max(serviceImpacts.length, 1)) * 100,
    );
    return {
      mode: "RECOVERY_VERIFICATION",
      recovered_count: recovered.length,
      still_impacted_count: stillImpacted.length,
      recovery_pct: recoveryPct,
      still_impacted_names: stillImpacted.map((s) => s.name),
    };
  }
  const impactedBizCount = annotatedBizServices.length;
  const impactedTechCount = serviceImpacts.filter((s) => s.type === "technical_service").length;
  const severity =
    impactedBizCount > 2 ? "CRITICAL" : impactedBizCount > 0 ? "HIGH" : "NOMINAL";
  return {
    mode: "BLAST_RADIUS",
    impacted_biz_count: impactedBizCount,
    impacted_tech_count: impactedTechCount,
    severity,
  };
}

// ─── Output helpers ───────────────────────────────────────────────

function buildContent(
  dashboard: StatusDashboard,
  modeResult: ModeResult,
  shown: BizServiceWithDeps[],
  total: number,
  mode: string,
): string {
  const bizCount =
    modeResult.mode === "BLAST_RADIUS"
      ? modeResult.impacted_biz_count
      : modeResult.recovered_count + modeResult.still_impacted_count;
  const techCount = modeResult.mode === "BLAST_RADIUS" ? modeResult.impacted_tech_count : 0;
  const contextLine = `Health snapshot for dashboard '${dashboard.name}' (${dashboard.id}) — mode: ${mode} — ${bizCount} business services impacted, ${techCount} technical services affected`;

  const overview = [
    `Dashboard: ${dashboard.name}`,
    `ID: ${dashboard.id}`,
    `URL Slug: ${dashboard.url_slug}`,
    `Last Updated: ${dashboard.updated_at}`,
  ].join("\n");

  const summary =
    modeResult.mode === "BLAST_RADIUS"
      ? [
          `Mode: BLAST_RADIUS`,
          `Severity: ${modeResult.severity}`,
          `Impacted Business Services: ${modeResult.impacted_biz_count}`,
          `Affected Technical Services: ${modeResult.impacted_tech_count}`,
        ].join("\n")
      : [
          `Mode: RECOVERY_VERIFICATION`,
          `Recovery: ${modeResult.recovery_pct}%`,
          `Recovered Services: ${modeResult.recovered_count}`,
          `Still Impacted: ${modeResult.still_impacted_count}`,
        ].join("\n");

  const bizHeaders = ["Service Name", "Status", "Status Score", "Point of Contact", "Dependency Count"];
  const bizRows: Record<string, string>[] = shown.map((s) => ({
    "Service Name": s.name,
    "Status": s.status,
    "Status Score": s.status_score !== null ? String(s.status_score) : "N/A",
    "Point of Contact": s.point_of_contact,
    "Dependency Count": String(s.dependencies.length),
  }));
  const bizTable =
    shown.length > 0 ? formatCSV(bizHeaders, bizRows) : "(no impacted business services)";

  const depHeaders = ["Business Service", "Supporting Service", "Supporting Service Type"];
  const depRows: Record<string, string>[] = shown.flatMap((s) =>
    s.dependencies.map((dep) => ({
      "Business Service": s.name,
      "Supporting Service": dep.supporting_service_name,
      "Supporting Service Type": dep.supporting_service_type,
    })),
  );
  const depTable =
    depRows.length > 0 ? formatCSV(depHeaders, depRows) : "(no technical service dependencies)";

  return [
    contextLine,
    "",
    "## Dashboard Overview",
    overview,
    "",
    "## Blast Radius Summary",
    summary,
    "",
    `## Impacted Business Services (${shown.length} of ${total})`,
    bizTable,
    "",
    "## Technical Service Dependencies",
    depTable,
  ].join("\n");
}

function buildHints(modeResult: ModeResult, degraded: string[]): string[] {
  const hints: string[] = [
    "StatusDashboard service_impacts includes both business_service and technical_service types — filter by type field to distinguish them.",
    "ServiceDependency relationships describe supporting_service (upstream dependency) → dependent_service (downstream consumer) directionality.",
    "BusinessService status values reflect the highest-priority active incident impact on that service; 'active' indicates no current impact.",
  ];
  if (modeResult.mode === "BLAST_RADIUS") {
    if (modeResult.severity === "CRITICAL") {
      hints.push(
        `CRITICAL blast radius: ${modeResult.impacted_biz_count} business services impacted — consider immediate executive notification and cross-team incident bridge.`,
      );
    } else if (modeResult.severity === "HIGH") {
      hints.push(
        `HIGH severity blast radius: ${modeResult.impacted_biz_count} business services and ${modeResult.impacted_tech_count} technical services affected.`,
      );
    }
  } else {
    if (modeResult.still_impacted_count > 0) {
      hints.push(
        `${modeResult.still_impacted_count} services still showing impact — recovery incomplete. Do not declare all-clear until still_impacted_count === 0. Still impacted: ${modeResult.still_impacted_names.join(", ")}.`,
      );
    }
    if (modeResult.recovery_pct === 100) {
      hints.push(
        `All ${modeResult.recovered_count} services reporting active status — blast radius fully recovered. Safe to proceed with all-clear communication.`,
      );
    }
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ──────────────────────────────────────────────────────

export const incidentHealthSnapshotHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<PagerDutyClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as IncidentHealthSnapshotParams;
  validateRequiredString(params.dashboard_id, "dashboard_id");
  const mode = params.mode ?? "BLAST_RADIUS";
  const limit = params.limit ?? 25;

  // Step 1: Fetch c1 (CRITICAL, sequential — throw on failure)
  const dashResponse = await fetchStatusDashboard(ctx, params.dashboard_id);
  const dashboard = dashResponse.status_dashboard;
  if (!dashboard) throw noDataError("StatusDashboard", `dashboard_id ${params.dashboard_id}`);

  // Step 2: Fetch c2 and c3 in parallel
  const [impactsResult, bizServicesResult] = await Promise.allSettled([
    fetchServiceImpacts(ctx, params.dashboard_id, limit),
    fetchBusinessServiceImpacts(ctx),
  ]);

  const serviceImpacts: ServiceImpact[] =
    impactsResult.status === "fulfilled"
      ? (impactsResult.value.service_impacts ?? [])
      : [];
  const impactedBizServices: BusinessService[] =
    bizServicesResult.status === "fulfilled"
      ? (bizServicesResult.value.business_services ?? [])
      : [];
  const degraded: string[] = [];
  if (impactsResult.status === "rejected") degraded.push("ServiceImpacts");
  if (bizServicesResult.status === "rejected") degraded.push("BusinessServiceImpacts");

  // t3: LEFT JOIN impactedBizServices with serviceImpacts
  const annotatedBizServices = buildAnnotatedBizServices(impactedBizServices, serviceImpacts);

  // c4: fan-out per biz service (ENRICHMENT, max 10)
  const dependenciesMap = await buildDependenciesMap(ctx, annotatedBizServices);

  // t4: enrich with dependencies
  const bizServicesWithDeps: BizServiceWithDeps[] = annotatedBizServices.map((biz) => ({
    ...biz,
    dependencies: dependenciesMap.get(biz.id) ?? [],
  }));

  // t5: compute mode result
  const modeResult = computeModeResult(mode, annotatedBizServices, serviceImpacts);

  // t6: sort — non-active first, then by name ASC
  const sortedBizServices = [...bizServicesWithDeps].sort((a, b) => {
    const aScore = a.status === "active" ? 1 : 0;
    const bScore = b.status === "active" ? 1 : 0;
    if (aScore !== bScore) return aScore - bScore;
    return a.name.localeCompare(b.name);
  });

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = sortedBizServices.length;
  const shown = sortedBizServices.slice(0, maxResults);
  const content = buildContent(dashboard, modeResult, shown, total, mode);
  const { content: trimmed, pagination } = enforceTokenBudget(
    content,
    budget,
    total,
    shown.length,
    0,
  );

  // Step 4: Hints
  const hints = buildHints(modeResult, degraded);

  return { content: trimmed, hints, pagination };
};

void IncidentHealthSnapshotInput;
