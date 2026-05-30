import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { RulesetMigrationPlannerInput } from "./schema.js";
import type { RulesetMigrationPlannerParams } from "./types.js";
import type {
  RulesetItem,
  ServiceData,
  RulesetRuleData,
  OrchestrationPathData,
  ServiceMeta,
  ExistingOrchestration,
  MigrationRuleRow,
  MigrationSummaryStats,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/pagerduty-output.js";
import { noDataError, validateRequiredString } from "../../adapter/pagerduty-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchRulesets(ctx: ToolContext<PagerDutyClient>): Promise<{ rulesets: RulesetItem[] }> {
  return ctx.provider.get<{ rulesets: RulesetItem[] }>("/rulesets");
}

async function fetchService(
  ctx: ToolContext<PagerDutyClient>,
  serviceId: string,
): Promise<{ service: ServiceData }> {
  return ctx.provider.get<{ service: ServiceData }>(`/services/${serviceId}`);
}

async function fetchRulesetRules(
  ctx: ToolContext<PagerDutyClient>,
  rulesetId: string,
): Promise<{ rules: RulesetRuleData[] }> {
  return ctx.provider.get<{ rules: RulesetRuleData[] }>(`/rulesets/${rulesetId}/rules`);
}

async function fetchServiceOrchestration(
  ctx: ToolContext<PagerDutyClient>,
  serviceId: string,
): Promise<OrchestrationPathData | null> {
  try {
    const res = await ctx.provider.get<{ orchestration_path: OrchestrationPathData }>(
      `/event_orchestrations/services/${serviceId}`,
    );
    return res.orchestration_path ?? null;
  } catch {
    return null;
  }
}

// ─── Derive / Compute helpers ─────────────────────────────────────

function deriveServiceMeta(service: ServiceData): ServiceMeta {
  return {
    id: service.id,
    name: service.name,
    status: service.status,
    escalation_policy_id: service.escalation_policy.id,
    escalation_policy_name: service.escalation_policy.name,
    team_ids: service.teams.map((t) => t.id).join(", "),
  };
}

function deriveOrchestrationState(raw: OrchestrationPathData | null): ExistingOrchestration {
  if (!raw) {
    return { configured: false, rule_count: 0, sets: [], created_at: null, updated_at: null };
  }
  const ruleCount = raw.sets.reduce((sum, set) => sum + set.rules.length, 0);
  return {
    configured: true,
    rule_count: ruleCount,
    sets: raw.sets,
    created_at: raw.created_at,
    updated_at: raw.updated_at,
  };
}

function computeMigrationStatus(
  ruleId: string,
  orchestration: ExistingOrchestration,
): "MIGRATED" | "PENDING" {
  if (!orchestration.configured) return "PENDING";
  return orchestration.sets.some((set) => set.rules.some((r) => r.label?.includes(ruleId)))
    ? "MIGRATED"
    : "PENDING";
}

function computeMigrationRows(
  rules: RulesetRuleData[],
  orchestration: ExistingOrchestration,
  serviceId: string,
): MigrationRuleRow[] {
  const targeted = rules
    .filter((r) => r.actions.route_to === serviceId || r.catch_all)
    .sort((a, b) => {
      const ap = a.position ?? Infinity;
      const bp = b.position ?? Infinity;
      return ap - bp;
    });
  return targeted.map((r) => ({
    id: r.id,
    position: r.position,
    disabled: r.disabled,
    catch_all: r.catch_all,
    conditions_raw: r.conditions,
    conditions_summary: r.catch_all
      ? "CATCH_ALL (default route)"
      : JSON.stringify(r.conditions ?? {}),
    route_to: r.actions.route_to,
    severity: r.actions.severity ?? "inherit",
    suppress: r.actions.suppress,
    migration_status: computeMigrationStatus(r.id, orchestration),
  }));
}

function computeSummaryStats(
  rows: MigrationRuleRow[],
  candidateRulesets: RulesetItem[],
  orchestration: ExistingOrchestration,
): MigrationSummaryStats {
  const pending = rows.filter((r) => r.migration_status === "PENDING").length;
  return {
    total_rules: rows.length,
    pending_count: pending,
    migrated_count: rows.length - pending,
    ruleset_name: candidateRulesets[0]?.name ?? "Unknown",
    orchestration_status: orchestration.configured ? "CONFIGURED" : "NOT_CONFIGURED",
  };
}

function buildOutputSections(
  serviceMeta: ServiceMeta,
  rulesetName: string,
  orchestration: ExistingOrchestration,
  shownRows: MigrationRuleRow[],
  stats: MigrationSummaryStats,
): string {
  const section1 = [
    `## Service & Ruleset Overview`,
    `Service: ${serviceMeta.name}`,
    `Service ID: ${serviceMeta.id}`,
    `Status: ${serviceMeta.status}`,
    `Escalation Policy: ${serviceMeta.escalation_policy_name} (${serviceMeta.escalation_policy_id})`,
    `Team IDs: ${serviceMeta.team_ids || "none"}`,
    `Analyzing Ruleset: ${rulesetName}`,
  ].join("\n");

  const section2 = [
    `## Existing Service Orchestration`,
    `Configured: ${orchestration.configured}`,
    `Rule Count: ${orchestration.rule_count}`,
    `Created At: ${orchestration.created_at ?? "N/A"}`,
    `Updated At: ${orchestration.updated_at ?? "N/A"}`,
  ].join("\n");

  const tableHeaders = ["Position", "Rule ID", "Conditions", "Route To", "Severity", "Suppressed", "Migration Status"];
  const tableRows: Record<string, string>[] = shownRows.map((row) => ({
    "Position": String(row.position ?? ""),
    "Rule ID": row.id,
    "Conditions": row.conditions_summary,
    "Route To": row.route_to ?? "",
    "Severity": row.severity,
    "Suppressed": String(row.suppress),
    "Migration Status": row.migration_status,
  }));
  const tableContent =
    shownRows.length === 0
      ? "No ruleset rules found routing to this service."
      : formatCSV(tableHeaders, tableRows);
  const section3 = `## Event Rules Migration Plan\n${tableContent}`;

  const section4 = [
    `## Migration Summary`,
    `Total Rules: ${stats.total_rules}`,
    `Pending: ${stats.pending_count}`,
    `Migrated: ${stats.migrated_count}`,
    `Ruleset: ${rulesetName}`,
    `Orchestration Status: ${stats.orchestration_status}`,
  ].join("\n");

  return [section1, section2, section3, section4].join("\n\n");
}

function buildHints(
  stats: MigrationSummaryStats,
  orchestration: ExistingOrchestration,
  totalMigrationRows: number,
): string[] {
  const hints: string[] = [
    "Global Rulesets are deprecated in PagerDuty; Event Orchestration is the recommended replacement for all event routing logic.",
    "Each Ruleset event rule maps to a single conditions+actions rule block within an EventOrchestration router path.",
    "Service-level Event Orchestration (/event_orchestrations/services/{service_id}) executes after global routing and is scoped to a single service.",
  ];
  if (!orchestration.configured) {
    hints.push(
      "No service-level Event Orchestration exists yet for this service. A new orchestration must be provisioned via POST /event_orchestrations before rules can be migrated.",
    );
  }
  if (stats.pending_count > 0) {
    hints.push(
      `${stats.pending_count} of ${stats.total_rules} ruleset rules are still pending migration to Event Orchestration.`,
    );
  }
  if (stats.pending_count === 0 && stats.total_rules > 0) {
    hints.push(
      `All ${stats.total_rules} ruleset rules appear to have equivalent orchestration rules. Validate logic equivalence manually before decommissioning the ruleset.`,
    );
  }
  if (totalMigrationRows === 0) {
    hints.push(
      "No rules in the analyzed ruleset route events to this service. Verify the correct ruleset_id or service_id was provided.",
    );
  }
  return hints;
}

// ─── Handler ──────────────────────────────────────────────────────

export const rulesetMigrationPlannerHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<PagerDutyClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as RulesetMigrationPlannerParams;
  validateRequiredString(params.service_id, "service_id");

  // Round 1: Fetch rulesets + service in parallel
  const [r1, r2] = await Promise.allSettled([
    fetchRulesets(ctx),
    fetchService(ctx, params.service_id),
  ]);
  if (r1.status === "rejected") throw noDataError("Ruleset", "account rulesets");
  if (r2.status === "rejected") throw noDataError("Service", `service ${params.service_id}`);

  const rulesets = r1.value.rulesets ?? [];
  const service = r2.value.service;

  // t1: Filter candidate rulesets
  let candidateRulesets = rulesets;
  if (params.ruleset_id) {
    candidateRulesets = rulesets.filter((rs) => rs.id === params.ruleset_id);
    if (candidateRulesets.length === 0) {
      throw noDataError("Ruleset", `ruleset ${params.ruleset_id}`);
    }
  }
  const rulesetId = params.ruleset_id ?? rulesets[0]?.id;
  if (!rulesetId) throw noDataError("Ruleset", "account rulesets");

  // Round 2: Fetch rules + orchestration in parallel
  const [r3, r4] = await Promise.allSettled([
    fetchRulesetRules(ctx, rulesetId),
    fetchServiceOrchestration(ctx, params.service_id),
  ]);
  if (r3.status === "rejected") throw noDataError("RulesetRule", `ruleset ${rulesetId}`);

  const rules = r3.value.rules ?? [];
  const orchestrationRaw = r4.status === "fulfilled" ? r4.value : null;

  // t3 + t4 + t5
  const serviceMeta = deriveServiceMeta(service);
  const orchestration = deriveOrchestrationState(orchestrationRaw);
  const migrationRows = computeMigrationRows(rules, orchestration, params.service_id);
  const stats = computeSummaryStats(migrationRows, candidateRulesets, orchestration);

  // Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = migrationRows.length;
  const shownRows = migrationRows.slice(0, maxResults);

  const contextLine = `Migration plan for service ${params.service_id} (${serviceMeta.name}): ${stats.total_rules} ruleset rules found, ${stats.pending_count} pending migration to Event Orchestration`;
  const sections = buildOutputSections(serviceMeta, stats.ruleset_name, orchestration, shownRows, stats);
  const content = `${contextLine}\n\n${sections}`;

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, total, shownRows.length, 0,
  );

  const hints = buildHints(stats, orchestration, migrationRows.length);

  return { content: trimmed, hints, pagination };
};

void RulesetMigrationPlannerInput;
