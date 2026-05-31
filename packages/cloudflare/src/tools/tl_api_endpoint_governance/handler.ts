import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import { ApiEndpointGovernanceInput } from "./schema.js";
import type {
  ApiEndpointGovernanceParams,
  ZoneMeta,
  DiscoveredOperation,
  RegisteredOperation,
  GovernanceSummary,
  UserSchemaDetail,
  ZoneApiResponse,
  DiscoveryApiResponse,
  OperationsApiResponse,
  UserSchemaApiResponse,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";

void ApiEndpointGovernanceInput;

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchZone(ctx: ToolContext<CloudflareClient>, zoneId: string): Promise<CloudflareResponse<ZoneApiResponse["result"]>> {
  return ctx.provider.get<ZoneApiResponse["result"]>(`/zones/${zoneId}`);
}

async function fetchDiscoveredOperations(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<CloudflareResponse<NonNullable<DiscoveryApiResponse["result"]>>> {
  return ctx.provider.get<NonNullable<DiscoveryApiResponse["result"]>>(`/zones/${zoneId}/api_gateway/discovery/operations`);
}

async function fetchRegisteredOperations(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<CloudflareResponse<NonNullable<OperationsApiResponse["result"]>>> {
  return ctx.provider.get<NonNullable<OperationsApiResponse["result"]>>(`/zones/${zoneId}/api_gateway/operations`);
}

async function fetchUserSchema(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
  schemaId: string,
): Promise<CloudflareResponse<UserSchemaApiResponse["result"]> | null> {
  try {
    return await ctx.provider.get<UserSchemaApiResponse["result"]>(`/zones/${zoneId}/api_gateway/user_schemas/${schemaId}`);
  } catch {
    return null;
  }
}

// ─── Transform helpers ────────────────────────────────────────────

function extractDiscoveredOperations(
  result: NonNullable<DiscoveryApiResponse["result"]>,
): DiscoveredOperation[] {
  return result.map((item) => ({
    operation_id: item.operation_id,
    method: item.method,
    host: item.host,
    endpoint: item.endpoint,
    state: item.state,
    last_updated: item.last_updated,
  }));
}

function extractRegisteredOperations(
  result: NonNullable<OperationsApiResponse["result"]>,
): RegisteredOperation[] {
  return result.map((item) => ({
    operation_id: item.operation_id,
    method: item.method,
    host: item.host,
    endpoint: item.endpoint,
    schema_active: item.features?.schema_info?.active ?? false,
    schema_id: item.features?.schema_info?.schema_id ?? null,
  }));
}

function computeGovernanceSummary(
  discovered: DiscoveredOperation[],
  registered: RegisteredOperation[],
  shadowCount: number,
): GovernanceSummary {
  const schemaCoveredCount = registered.filter((op) => op.schema_active).length;
  return {
    total_discovered: discovered.length,
    total_registered: registered.length,
    shadow_api_count: shadowCount,
    schema_covered_count: schemaCoveredCount,
    schema_coverage_pct:
      registered.length > 0
        ? Math.round((schemaCoveredCount / registered.length) * 100)
        : 0,
  };
}

function formatZoneStatus(zone: ZoneMeta): string {
  return [
    `Zone ID: ${zone.zone_id}`,
    `Zone Name: ${zone.zone_name}`,
    `Zone Status: ${zone.zone_status}`,
    `Plan: ${zone.plan_name}`,
  ].join("\n");
}

function formatGovernanceSummarySection(
  summary: GovernanceSummary,
  schemaName: string | null,
  schemaValidation: boolean | null,
): string {
  const lines = [
    `Total Discovered: ${summary.total_discovered}`,
    `Total Registered: ${summary.total_registered}`,
    `Shadow API Candidates: ${summary.shadow_api_count}`,
    `Schema Covered: ${summary.schema_covered_count}`,
    `Schema Coverage: ${summary.schema_coverage_pct}%`,
  ];
  if (schemaName !== null) {
    lines.push(`Schema Target: ${schemaName}`);
    lines.push(`Schema Validation Enabled: ${String(schemaValidation)}`);
  }
  return lines.join("\n");
}

function buildGovernanceHints(
  params: ApiEndpointGovernanceParams,
  summary: GovernanceSummary,
  c4Result: UserSchemaDetail | null,
  degraded: string[],
): string[] {
  const hints: string[] = [
    "Discovered operation states: 'review' = pending classification, 'saved' = promoted to registry, 'ignored' = excluded from governance",
    "Shadow API candidates are endpoints observed in traffic but not registered in API Shield — they lack schema validation and rate limiting coverage",
    "Schema coverage percentage reflects the proportion of registered operations with an active schema validation binding",
  ];
  if (summary.shadow_api_count > 0) {
    hints.push(
      `${summary.shadow_api_count} shadow API candidate(s) detected — review state and promote to registry or mark as ignored to resolve governance gap`,
    );
  }
  if (summary.schema_coverage_pct < 50) {
    hints.push(
      `Schema coverage is below 50% (${summary.schema_coverage_pct}%) — consider uploading an OpenAPI schema and enabling enforcement to improve API validation posture`,
    );
  }
  if (summary.schema_coverage_pct === 0 && summary.total_registered > 0) {
    hints.push(
      "No registered operations have schema validation active — API Shield is configured without any schema enforcement",
    );
  }
  if (params.schema_id && c4Result === null) {
    hints.push(
      "Requested schema_id was not found — verify the schema identifier and ensure the schema was uploaded to this zone",
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ──────────────────────────────────────────────────────

export const apiEndpointGovernanceHandler = async (
  rawParams: ApiEndpointGovernanceParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as ApiEndpointGovernanceParams;

  // Fetch zone (c1 — CRITICAL)
  const zoneResponse = await fetchZone(ctx, params.zone_id);
  const zoneResult = zoneResponse.result;
  const zoneMeta: ZoneMeta = {
    zone_id: zoneResult.id,
    zone_name: zoneResult.name,
    zone_status: zoneResult.status,
    plan_name: zoneResult.plan.name,
  };

  // Fetch discovery + operations in parallel (c2 & c3 — CRITICAL, both depend on c1)
  const [discoveryRes, operationsRes] = await Promise.allSettled([
    fetchDiscoveredOperations(ctx, params.zone_id),
    fetchRegisteredOperations(ctx, params.zone_id),
  ]);

  const degraded: string[] = [];
  const rawDiscovered =
    discoveryRes.status === "fulfilled" ? (discoveryRes.value.result ?? []) : [];
  const rawRegistered =
    operationsRes.status === "fulfilled" ? (operationsRes.value.result ?? []) : [];
  if (discoveryRes.status === "rejected") degraded.push("DiscoveredOperations");
  if (operationsRes.status === "rejected") degraded.push("RegisteredOperations");
  if (discoveryRes.status === "rejected" && operationsRes.status === "rejected") {
    throw noDataError("ApiShield", `zone ${params.zone_id}`);
  }

  // Optionally fetch user schema (c4 — OPTIONAL, only when schema_id is provided)
  let c4Result: UserSchemaDetail | null = null;
  if (params.schema_id) {
    const schemaRes = await fetchUserSchema(ctx, params.zone_id, params.schema_id);
    c4Result = schemaRes?.result ?? null;
  }

  // Transform: t2–t3 extract, t4 filter, t6 aggregate, t7–t8 sort
  const discovered = extractDiscoveredOperations(rawDiscovered);
  const registered = extractRegisteredOperations(rawRegistered);
  const registeredIds = new Set(registered.map((op) => op.operation_id));
  const shadowCandidates = discovered.filter((op) => !registeredIds.has(op.operation_id));
  const summary = computeGovernanceSummary(discovered, registered, shadowCandidates.length);

  const shadowSorted = [...shadowCandidates].sort(
    (a, b) => a.method.localeCompare(b.method) || a.endpoint.localeCompare(b.endpoint),
  );
  const registeredSorted = [...registered].sort(
    (a, b) =>
      Number(a.schema_active) - Number(b.schema_active) ||
      a.method.localeCompare(b.method) ||
      a.endpoint.localeCompare(b.endpoint),
  );

  // Format output with token budget
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const shadowShown = shadowSorted.slice(0, maxResults);
  const regShown = registeredSorted.slice(0, maxResults);

  const shadowRows: Record<string, string>[] = shadowShown.map((op) => ({
    "Method": op.method,
    "Host": op.host,
    "Endpoint": op.endpoint,
    "State": op.state,
    "Last Updated": op.last_updated,
  }));
  const regRows: Record<string, string>[] = regShown.map((op) => ({
    "Method": op.method,
    "Host": op.host,
    "Endpoint": op.endpoint,
    "Schema Active": String(op.schema_active),
  }));

  const shadowCsv =
    shadowRows.length > 0
      ? formatCSV(
          ["Method", "Host", "Endpoint", "State", "Last Updated"],
          shadowRows,
        )
      : "(none)";
  const regCsv =
    regRows.length > 0
      ? formatCSV(
          ["Method", "Host", "Endpoint", "Schema Active"],
          regRows,
        )
      : "(none)";

  const contextLine = `Zone ${zoneMeta.zone_name}: ${summary.total_discovered} discovered operations, ${summary.shadow_api_count} shadow API candidates, ${summary.schema_coverage_pct}% schema coverage`;
  const content = [
    contextLine,
    "",
    "## Zone & API Shield Status",
    formatZoneStatus(zoneMeta),
    "",
    "## Shadow API Candidates",
    `Showing ${shadowShown.length} of ${shadowSorted.length}`,
    shadowCsv,
    "",
    "## Registered Operations — Schema Coverage",
    `Showing ${regShown.length} of ${registeredSorted.length}`,
    regCsv,
    "",
    "## Governance Summary",
    formatGovernanceSummarySection(
      summary,
      c4Result?.name ?? null,
      c4Result?.validation_enabled ?? null,
    ),
  ].join("\n");

  const totalRows = shadowSorted.length + registeredSorted.length;
  const shownRows = shadowShown.length + regShown.length;
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, totalRows, shownRows, 0);

  const hints = buildGovernanceHints(params, summary, c4Result, degraded);

  return { content: trimmed, hints, pagination };
};
