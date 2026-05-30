import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { ServiceTopologySnapshotInput } from "./schema.js";
import type {
  ServiceTopologySnapshotParams,
  RawBusinessService,
  RawTechnicalService,
  RawDependencyRelationship,
  MappedBS,
  MappedTS,
  MappedDep,
  DepMapEntry,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/pagerduty-output.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchBusinessServices(
  ctx: ToolContext<PagerDutyClient>,
  params: ServiceTopologySnapshotParams,
): Promise<{ business_services: RawBusinessService[]; total: number }> {
  const queryParams: Record<string, string> = { limit: "100" };
  if (params.team_id) queryParams["team_id"] = params.team_id;
  return ctx.provider.get<{ business_services: RawBusinessService[]; total: number }>(
    "/business_services",
    queryParams,
  );
}

async function fetchTechnicalServices(
  ctx: ToolContext<PagerDutyClient>,
  params: ServiceTopologySnapshotParams,
): Promise<{ services: RawTechnicalService[]; total: number }> {
  const queryParams: Record<string, string> = { limit: "100" };
  if (params.team_id) queryParams["team_ids[]"] = params.team_id;
  return ctx.provider.get<{ services: RawTechnicalService[]; total: number }>(
    "/services",
    queryParams,
  );
}

async function fetchServiceDependencies(
  ctx: ToolContext<PagerDutyClient>,
  bsId: string,
): Promise<{ relationships: RawDependencyRelationship[] }> {
  return ctx.provider.get<{ relationships: RawDependencyRelationship[] }>(
    `/service_dependencies/business_services/${bsId}`,
    {},
  );
}

// ─── Transform helpers ────────────────────────────────────────────

function mapBusinessServices(raw: RawBusinessService[]): MappedBS[] {
  return raw.map((item) => ({
    id: item.id,
    name: item.name,
    description: item.description ?? "",
    point_of_contact: item.point_of_contact ?? "",
    team_id: item.team?.id ?? null,
    team_name: item.team?.name ?? null,
  }));
}

function mapTechnicalServices(raw: RawTechnicalService[]): MappedTS[] {
  return raw.map((item) => ({
    id: item.id,
    name: item.name,
    status: item.status ?? "unknown",
    description: item.description ?? "",
    team_ids: item.teams?.map((t) => t.id) ?? [],
  }));
}

function extractDependencies(
  depResults: PromiseSettledResult<{ relationships: RawDependencyRelationship[] }>[],
): { allDependencies: MappedDep[]; c3Degraded: boolean } {
  let c3Degraded = false;
  const allDepsMap = new Map<string, MappedDep>();
  for (const res of depResults) {
    if (res.status === "rejected") {
      c3Degraded = true;
      continue;
    }
    for (const rel of res.value.relationships ?? []) {
      if (!allDepsMap.has(rel.id)) {
        allDepsMap.set(rel.id, {
          dependency_id: rel.id,
          supporting_service_id: rel.supporting_service.id,
          supporting_service_type: rel.supporting_service.type,
          dependent_service_id: rel.dependent_service.id,
          dependent_service_type: rel.dependent_service.type,
        });
      }
    }
  }
  return { allDependencies: Array.from(allDepsMap.values()), c3Degraded };
}

function computeWiredServiceIds(deps: MappedDep[]): Set<string> {
  const wired = new Set<string>();
  for (const dep of deps) {
    if (dep.supporting_service_type === "service") {
      wired.add(dep.supporting_service_id);
    }
  }
  return wired;
}

function buildDependencyMap(
  businessServices: MappedBS[],
  allDeps: MappedDep[],
  techIndex: Map<string, MappedTS>,
): DepMapEntry[] {
  return businessServices.map((bs) => {
    const matchingDeps = allDeps.filter((d) => d.dependent_service_id === bs.id);
    const supporting = matchingDeps
      .map((d) => ({
        ts_id: d.supporting_service_id,
        ts_name: techIndex.get(d.supporting_service_id)?.name ?? "(unknown)",
        ts_status: techIndex.get(d.supporting_service_id)?.status ?? "unknown",
      }))
      .sort((a, b) => a.ts_name.localeCompare(b.ts_name));
    return {
      bs_id: bs.id,
      bs_name: bs.name,
      bs_description: bs.description,
      bs_poc: bs.point_of_contact,
      bs_team_name: bs.team_name ?? "",
      supporting_services: supporting,
      supporting_count: matchingDeps.length,
    };
  });
}

// ─── Format helpers ───────────────────────────────────────────────

function formatBusinessOverview(
  sortedMap: DepMapEntry[],
  maxResults: number,
): { csv: string; shown: number; total: number } {
  const total = sortedMap.length;
  const slice = sortedMap.slice(0, maxResults);
  const headers = ["Business Service", "Description", "Point of Contact", "Team", "Supporting Services"];
  const rows: Record<string, string>[] = slice.map((entry) => ({
    "Business Service": entry.bs_name,
    "Description": entry.bs_description,
    "Point of Contact": entry.bs_poc,
    "Team": entry.bs_team_name,
    "Supporting Services": String(entry.supporting_count),
  }));
  return { csv: formatCSV(headers, rows), shown: slice.length, total };
}

function formatDependencyEdges(sortedMap: DepMapEntry[]): string {
  const headers = ["Business Service", "Technical Service", "Technical Service Status"];
  const rows: Record<string, string>[] = [];
  for (const entry of sortedMap) {
    for (const ss of entry.supporting_services) {
      rows.push({
        "Business Service": entry.bs_name,
        "Technical Service": ss.ts_name,
        "Technical Service Status": ss.ts_status,
      });
    }
  }
  return formatCSV(headers, rows);
}

function formatOrphanList(orphans: MappedTS[]): string {
  if (orphans.length === 0) return "(none)";
  return orphans.map((o) => `- ${o.name} [${o.status}]`).join("\n");
}

function buildHints(
  businessServiceCount: number,
  technicalServiceCount: number,
  orphanCount: number,
  mode: string,
  c3Degraded: boolean,
): string[] {
  const hints: string[] = [
    "Service status values: active, warning, critical, maintenance, disabled",
    "Orphan services are technical services with no business service parent — they receive incidents but are excluded from business service impact calculations during active incidents",
    "ServiceDependency is directional: supporting_service is the technical service that supports the dependent business service",
    "Business services with supporting_count = 0 will not propagate incident impact to the business service layer",
  ];
  if (orphanCount > 0) {
    hints.push(
      `${orphanCount} technical services have no business service parent and will not appear in business service impact views during incidents`,
    );
  }
  if (businessServiceCount === 0) {
    hints.push(
      "No business services found — create business services to group technical services for executive visibility and incident impact tracking",
    );
  }
  if (technicalServiceCount === 0) {
    hints.push(
      "No technical services found — technical services receive alerts and are required before business service dependencies can be wired",
    );
  }
  if (mode === "DEPENDENCY_WIRING") {
    hints.push(
      "Review the Dependency Edges section to identify which business service to associate the new technical service with; check Orphan Technical Services for any already-created-but-unwired services",
    );
  }
  if (c3Degraded) {
    hints.push(
      "Partial data: ServiceDependency API(s) unavailable — dependency edges and orphan detection may be incomplete",
    );
  }
  return hints;
}

// ─── Handler ──────────────────────────────────────────────────────

export const serviceTopologySnapshotHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<PagerDutyClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as ServiceTopologySnapshotParams;

  // Step 1: Fetch c1 + c2 in parallel — both CRITICAL
  const [r1, r2] = await Promise.allSettled([
    fetchBusinessServices(ctx, params),
    fetchTechnicalServices(ctx, params),
  ]);
  if (r1.status === "rejected") throw r1.reason as Error;
  if (r2.status === "rejected") throw r2.reason as Error;

  // Step 2: t1 + t2 — extract
  const businessServices = mapBusinessServices(r1.value.business_services ?? []);
  const technicalServices = mapTechnicalServices(r2.value.services ?? []);

  // c3 fanout — ENRICHMENT (one call per business service, graceful degradation)
  const depResults = businessServices.length > 0
    ? await Promise.allSettled(businessServices.map((bs) => fetchServiceDependencies(ctx, bs.id)))
    : [];

  // t3 — merge + deduplicate dependencies
  const { allDependencies, c3Degraded } = extractDependencies(depResults);

  // t4 — wired service IDs set
  const wiredServiceIdSet = computeWiredServiceIds(allDependencies);

  // t5 — orphan services (not wired), sorted by name ASC
  const orphanServices = technicalServices
    .filter((ts) => !wiredServiceIdSet.has(ts.id))
    .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));

  // t6 — dependency map; t7 — sort by business service name ASC
  const techIndex = new Map<string, MappedTS>(technicalServices.map((ts) => [ts.id, ts]));
  const sortedMap = buildDependencyMap(businessServices, allDependencies, techIndex).sort((a, b) =>
    a.bs_name.toLowerCase().localeCompare(b.bs_name.toLowerCase()),
  );

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const businessServiceCount = businessServices.length;
  const technicalServiceCount = technicalServices.length;
  const orphanCount = orphanServices.length;
  const contextLine = `Topology snapshot: ${businessServiceCount} business services, ${technicalServiceCount} technical services, ${orphanCount} orphans detected`;

  const { csv: overviewCsv, shown, total } = formatBusinessOverview(sortedMap, maxResults);
  const edgesCsv = formatDependencyEdges(sortedMap);
  const orphanList = formatOrphanList(orphanServices);

  const content = [
    contextLine,
    "",
    "## Business Service Overview",
    overviewCsv,
    "",
    "## Dependency Edges",
    edgesCsv,
    "",
    "## Orphan Technical Services",
    orphanList,
  ].join("\n");

  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shown, 0);

  // Step 4: Hints
  const hints = buildHints(businessServiceCount, technicalServiceCount, orphanCount, params.mode ?? "FULL_TOPOLOGY", c3Degraded);

  return { content: trimmed, hints, pagination };
};

void ServiceTopologySnapshotInput;
