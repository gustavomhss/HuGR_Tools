import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { OrchestrationPipelineInspectorInput } from "./schema.js";
import type {
  OrchestrationPipelineInspectorParams,
  OrchestrationMeta,
  GlobalPathRulesRow,
  CacheVariablesRow,
  RouterConfigurationRow,
  PipelineSummary,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/pagerduty-output.js";
import { noDataError, validateRequiredString } from "../../adapter/pagerduty-errors.js";

// ─── Internal response types ─────────────────────────────────────

interface OrchestrationApiResponse {
  orchestration: {
    id: string;
    name: string;
    description: string;
    integration_type: string;
    team: { id: string; type: string };
    routes_count: number;
    created_at: string;
    updated_at: string;
  };
}

type OrchPathSets = Array<{
  id: string;
  rules: Array<{
    id: string;
    label: string;
    conditions: unknown[];
    actions: Record<string, unknown>;
  }>;
}>;

interface OrchPathApiResponse {
  orchestration_path: {
    parent: { id: string; type: string };
    sets: OrchPathSets;
    created_at: string;
    updated_at: string;
  };
}

interface CacheVarsApiResponse {
  cache_variables: Array<{
    id: string;
    name: string;
    type: string;
    ttl_seconds: number;
    conditions: unknown[];
    configuration: Record<string, unknown>;
  }>;
}

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchOrchestration(
  ctx: ToolContext<PagerDutyClient>,
  id: string,
): Promise<OrchestrationApiResponse> {
  return ctx.provider.get<OrchestrationApiResponse>(`/event_orchestrations/${id}`);
}

async function fetchGlobalPath(
  ctx: ToolContext<PagerDutyClient>,
  id: string,
): Promise<OrchPathApiResponse> {
  return ctx.provider.get<OrchPathApiResponse>(`/event_orchestrations/${id}/global`);
}

async function fetchCacheVariables(
  ctx: ToolContext<PagerDutyClient>,
  id: string,
  limit: number,
): Promise<CacheVarsApiResponse> {
  return ctx.provider.get<CacheVarsApiResponse>(
    `/event_orchestrations/${id}/cache_variables`,
    { limit: String(limit) },
  );
}

async function fetchRouter(
  ctx: ToolContext<PagerDutyClient>,
  id: string,
): Promise<OrchPathApiResponse> {
  return ctx.provider.get<OrchPathApiResponse>(`/event_orchestrations/${id}/router`);
}

// ─── Transform helpers ───────────────────────────────────────────

function extractGlobalRules(sets: OrchPathSets): GlobalPathRulesRow[] {
  const rows: GlobalPathRulesRow[] = [];
  for (const set of sets) {
    for (const rule of set.rules) {
      rows.push({
        set_id: set.id,
        rule_id: rule.id,
        label: rule.label || "(unlabeled)",
        condition_count: rule.conditions.length,
        actions_summary: JSON.stringify(rule.actions),
      });
    }
  }
  return rows.sort(
    (a, b) => a.set_id.localeCompare(b.set_id) || a.rule_id.localeCompare(b.rule_id),
  );
}

function extractCacheVariables(
  vars: CacheVarsApiResponse["cache_variables"],
): CacheVariablesRow[] {
  return vars
    .map((v) => ({
      id: v.id,
      name: v.name,
      type: v.type,
      ttl_seconds: v.ttl_seconds,
      condition_count: v.conditions.length,
      configuration: JSON.stringify(v.configuration),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function extractRouterRules(sets: OrchPathSets): RouterConfigurationRow[] {
  const rows: RouterConfigurationRow[] = [];
  for (const set of sets) {
    for (const rule of set.rules) {
      const actions = rule.actions as { route_to?: string };
      rows.push({
        set_id: set.id,
        rule_id: rule.id,
        label: rule.label || "(unlabeled)",
        route_to: actions.route_to ?? "(catch-all)",
        condition_count: rule.conditions.length,
      });
    }
  }
  return rows.sort(
    (a, b) => a.set_id.localeCompare(b.set_id) || a.rule_id.localeCompare(b.rule_id),
  );
}

// ─── Format helpers ──────────────────────────────────────────────

function buildContent(
  orchMeta: OrchestrationMeta,
  globalRules: GlobalPathRulesRow[],
  cacheVariables: CacheVariablesRow[],
  routerRules: RouterConfigurationRow[],
  summary: PipelineSummary,
  maxResults: number,
): string {
  const contextLine = `Inspecting orchestration ${summary.orchestration_name} (${summary.orchestration_id}) — ${summary.global_rule_count} global rules, ${summary.cache_variable_count} cache variables, ${summary.router_rule_count} router rules`;

  const kvLines = [
    `ID: ${orchMeta.id}`,
    `Name: ${orchMeta.name}`,
    `Description: ${orchMeta.description || "(none)"}`,
    `Integration Type: ${orchMeta.integration_type}`,
    `Team ID: ${orchMeta.team_id}`,
    `Routes Count: ${String(orchMeta.routes_count)}`,
    `Created At: ${orchMeta.created_at}`,
    `Updated At: ${orchMeta.updated_at}`,
  ].join("\n");

  const globalRows: Record<string, string>[] = globalRules.slice(0, maxResults).map((r) => ({
    "set_id": r.set_id,
    "rule_id": r.rule_id,
    "label": r.label,
    "condition_count": String(r.condition_count),
    "actions_summary": r.actions_summary,
  }));

  const cacheRows: Record<string, string>[] = cacheVariables.slice(0, maxResults).map((v) => ({
    "name": v.name,
    "type": v.type,
    "ttl_seconds": String(v.ttl_seconds),
    "condition_count": String(v.condition_count),
    "configuration": v.configuration,
  }));

  const routerRows: Record<string, string>[] = routerRules.slice(0, maxResults).map((r) => ({
    "set_id": r.set_id,
    "rule_id": r.rule_id,
    "label": r.label,
    "route_to": r.route_to,
    "condition_count": String(r.condition_count),
  }));

  return [
    contextLine,
    "",
    "## Orchestration Overview",
    kvLines,
    "",
    "## Global Path Rules",
    formatCSV(["set_id", "rule_id", "label", "condition_count", "actions_summary"], globalRows),
    "",
    "## Cache Variables",
    formatCSV(["name", "type", "ttl_seconds", "condition_count", "configuration"], cacheRows),
    "",
    "## Router Configuration",
    formatCSV(["set_id", "rule_id", "label", "route_to", "condition_count"], routerRows),
  ].join("\n");
}

function buildHints(summary: PipelineSummary, degraded: string[]): string[] {
  const hints: string[] = [
    "Cache variable types: trigger (boolean flag), regexp (regex-matched string), string (arbitrary string). TTL is in seconds; 0 means no expiration.",
    "Global path rules are evaluated first for all inbound events. Router rules determine which service-level orchestration path receives the event after global processing.",
    "Cache variables defined here are available for enrichment in both global and service-level rule conditions and actions via the {{cache_var.<name>}} syntax.",
  ];

  if (summary.cache_variable_count === 0) {
    hints.push(
      "No cache variables defined on this orchestration. Cache variable enrichment cannot be applied until at least one variable is created.",
    );
  }
  if (summary.global_rule_count === 0) {
    hints.push(
      "No global path rules configured. All inbound events pass through without global-level modification before reaching the router.",
    );
  }
  if (!summary.has_router) {
    hints.push(
      "Router configuration is empty or unavailable. Events may fall through to the catch-all unrouted path.",
    );
  }
  if (summary.cache_variable_count > 10) {
    hints.push(
      `${summary.cache_variable_count} cache variables found. Review TTL values to avoid stale enrichment data impacting routing decisions.`,
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const orchestrationPipelineInspectorHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<PagerDutyClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as OrchestrationPipelineInspectorParams;
  validateRequiredString(params.orchestration_id, "orchestration_id");

  // Step 1: Fetch c1 (sequential, CRITICAL)
  const orchResponse = await fetchOrchestration(ctx, params.orchestration_id);
  const orch = orchResponse.orchestration;
  if (!orch) throw noDataError("EventOrchestration", params.orchestration_id);

  // Step 2: Fetch c2, c3, c4 in parallel
  const limit = params.cache_variable_limit ?? 25;
  const [r2, r3, r4] = await Promise.allSettled([
    fetchGlobalPath(ctx, params.orchestration_id),
    fetchCacheVariables(ctx, params.orchestration_id, limit),
    fetchRouter(ctx, params.orchestration_id),
  ]);

  const degraded: string[] = [];
  const globalSets: OrchPathSets = r2.status === "fulfilled" ? r2.value.orchestration_path.sets : [];
  if (r2.status === "rejected") degraded.push("GlobalPath");
  const cacheVarsList: CacheVarsApiResponse["cache_variables"] =
    r3.status === "fulfilled" ? r3.value.cache_variables : [];
  if (r3.status === "rejected") degraded.push("CacheVariables");
  const routerSets: OrchPathSets =
    r4.status === "fulfilled" ? r4.value.orchestration_path.sets : [];

  // Step 3: Transform
  const orchMeta: OrchestrationMeta = {
    id: orch.id,
    name: orch.name,
    description: orch.description,
    integration_type: orch.integration_type,
    team_id: orch.team.id,
    routes_count: orch.routes_count,
    created_at: orch.created_at,
    updated_at: orch.updated_at,
  };

  const globalRules = extractGlobalRules(globalSets);
  const cacheVariables = extractCacheVariables(cacheVarsList);
  const routerRules = extractRouterRules(routerSets);

  const summary: PipelineSummary = {
    orchestration_name: orchMeta.name,
    orchestration_id: orchMeta.id,
    global_rule_count: globalRules.length,
    cache_variable_count: cacheVariables.length,
    router_rule_count: routerRules.length,
    has_router: routerRules.length > 0,
  };

  // Step 4: Format output
  const budget = getTokenBudget("detailed", ctx.env);
  const maxResults = getMaxResults("detailed");

  const content = buildContent(orchMeta, globalRules, cacheVariables, routerRules, summary, maxResults);
  const total = Math.max(globalRules.length, cacheVariables.length, routerRules.length, 1);
  const shown = Math.min(total, maxResults);
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shown, 0);

  const hints = buildHints(summary, degraded);

  return { content: trimmed, hints, pagination };
};

void OrchestrationPipelineInspectorInput;
