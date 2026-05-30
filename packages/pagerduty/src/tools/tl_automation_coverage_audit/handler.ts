import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { AutomationCoverageAuditInput } from "./schema.js";
import type {
  AutomationCoverageAuditParams,
  RulesetItem,
  OrchestrationItem,
  ServiceItem,
  TeamItem,
  TriggerItem,
  CoverageRow,
  WorkflowGapRow,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/pagerduty-output.js";
import { noDataError, validateRequiredString } from "../../adapter/pagerduty-errors.js";

// ─── Response envelope interfaces ────────────────────────────────

interface RulesetsResponse { rulesets: RulesetItem[]; total: number; more: boolean; }
interface OrchestrationsResponse { orchestrations: OrchestrationItem[]; total: number; more: boolean; }
interface ServicesResponse { services: ServiceItem[]; total: number; more: boolean; }
interface TeamsResponse { teams: TeamItem[]; total: number; more: boolean; }
interface TriggersResponse { triggers: TriggerItem[]; total: number; more: boolean; }

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchRulesets(ctx: ToolContext<PagerDutyClient>): Promise<RulesetsResponse> {
  return ctx.provider.get<RulesetsResponse>("/rulesets", {});
}

async function fetchOrchestrations(ctx: ToolContext<PagerDutyClient>): Promise<OrchestrationsResponse> {
  return ctx.provider.get<OrchestrationsResponse>("/event_orchestrations", {});
}

async function fetchServices(
  ctx: ToolContext<PagerDutyClient>,
  params: AutomationCoverageAuditParams,
): Promise<ServicesResponse> {
  const queryParams: Record<string, string> = {};
  if (params.team_id) queryParams["team_ids[]"] = params.team_id;
  queryParams["limit"] = String(params.limit ?? 100);
  return ctx.provider.get<ServicesResponse>("/services", queryParams);
}

async function fetchTeams(ctx: ToolContext<PagerDutyClient>): Promise<TeamsResponse> {
  return ctx.provider.get<TeamsResponse>("/teams", {});
}

async function fetchTriggers(ctx: ToolContext<PagerDutyClient>): Promise<TriggersResponse> {
  return ctx.provider.get<TriggersResponse>("/incident_workflows/triggers", {});
}

// ─── Compute helpers ──────────────────────────────────────────────

const COVERAGE_ORDER: Record<string, number> = { NONE: 0, RULESET_ONLY: 1, ORCHESTRATION_ONLY: 2, BOTH: 3 };

function computeCoverageMatrix(
  services: ServiceItem[],
  rulesetTeams: Set<string>,
  orchestrationTeams: Set<string>,
  teamMap: Record<string, string>,
): CoverageRow[] {
  const rows = services.map((svc) => {
    const teamId = svc.team?.id ?? "";
    const teamName = teamMap[teamId] ?? teamId;
    const hasRuleset = rulesetTeams.has(teamId);
    const hasOrchestration = orchestrationTeams.has(teamId);
    const coverageType =
      hasRuleset && hasOrchestration
        ? "BOTH"
        : hasRuleset
          ? "RULESET_ONLY"
          : hasOrchestration
            ? "ORCHESTRATION_ONLY"
            : "NONE";
    return { serviceId: svc.id, serviceName: svc.name, teamId, teamName, hasRuleset, hasOrchestration, coverageType };
  });
  return rows.sort((a, b) => {
    const diff = (COVERAGE_ORDER[a.coverageType] ?? 0) - (COVERAGE_ORDER[b.coverageType] ?? 0);
    return diff !== 0 ? diff : a.serviceName.localeCompare(b.serviceName);
  });
}

function computeWorkflowGapMatrix(
  services: ServiceItem[],
  triggeredServiceIds: Set<string>,
  teamMap: Record<string, string>,
): WorkflowGapRow[] {
  const rows = services.map((svc) => {
    const teamId = svc.team?.id ?? "";
    const teamName = teamMap[teamId] ?? teamId;
    const hasTrigger = triggeredServiceIds.has(svc.id);
    return { serviceId: svc.id, serviceName: svc.name, teamId, teamName, hasTrigger, gapStatus: hasTrigger ? "COVERED" : "GAP" };
  });
  return rows.sort((a, b) => {
    if (a.gapStatus !== b.gapStatus) return a.gapStatus === "GAP" ? -1 : 1;
    return a.serviceName.localeCompare(b.serviceName);
  });
}

// ─── Format helpers ───────────────────────────────────────────────

const STATIC_HINTS = [
  "Coverage is computed via team ownership: a service is considered 'covered' if its owning team has at least one Ruleset or EventOrchestration configured.",
  "Rulesets are the legacy event routing mechanism; EventOrchestrations are the modern replacement with advanced rule logic. Services showing 'RULESET_ONLY' coverage are migration candidates.",
  "Workflow trigger gap means no incident workflow trigger is currently associated with the service ID. The service may still have manual workflows available via on-demand invocation.",
  "Pagination is not automatically applied to Rulesets or EventOrchestrations calls — all records are fetched in a single page. For accounts with more than 100 rulesets or orchestrations, additional pages may be needed.",
];

function buildRoutingCoverageOutput(
  services: ServiceItem[],
  rulesetTeams: Set<string>,
  orchestrationTeams: Set<string>,
  teamMap: Record<string, string>,
  degraded: string[],
): { content: string; hints: string[]; total: number; shown: number } {
  const matrix = computeCoverageMatrix(services, rulesetTeams, orchestrationTeams, teamMap);
  const maxResults = getMaxResults("detailed");
  const shownRows = matrix.slice(0, maxResults);
  const headers = ["Service", "Team", "Has Ruleset", "Has Orchestration", "Coverage Type"];
  const rows: Record<string, string>[] = shownRows.map((r) => ({
    "Service": r.serviceName,
    "Team": r.teamName,
    "Has Ruleset": r.hasRuleset ? "Yes" : "No",
    "Has Orchestration": r.hasOrchestration ? "Yes" : "No",
    "Coverage Type": r.coverageType,
  }));
  const gapCount = matrix.filter((s) => s.coverageType === "NONE").length;
  const rulesetOnlyCount = matrix.filter((s) => s.coverageType === "RULESET_ONLY").length;
  const orchestrationOnlyCount = matrix.filter((s) => s.coverageType === "ORCHESTRATION_ONLY").length;
  const bothCount = matrix.filter((s) => s.coverageType === "BOTH").length;
  const covPct = matrix.length > 0
    ? Math.round(((matrix.length - gapCount) / matrix.length) * 100) + "%"
    : "0%";
  const summaryLines = [
    `Total Services: ${matrix.length}`,
    `Coverage: ${covPct}`,
    `No Coverage (NONE): ${gapCount}`,
    `Ruleset Only: ${rulesetOnlyCount}`,
    `Orchestration Only: ${orchestrationOnlyCount}`,
    `Both: ${bothCount}`,
  ].join("\n");
  const hints = [...STATIC_HINTS];
  if (gapCount > 0) hints.push(`${gapCount} services have no Ruleset or EventOrchestration coverage — events from these services route via default fallback only.`);
  if (rulesetOnlyCount > 0) hints.push(`${rulesetOnlyCount} services rely solely on legacy Rulesets — consider migrating to EventOrchestrations for advanced routing and enrichment capabilities.`);
  if (covPct === "100%") hints.push("All analyzed services have automation coverage configured for the selected mode.");
  if (degraded.length > 0) hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  const content = `## Routing Coverage Matrix\n\n${formatCSV(headers, rows)}\n\n## Summary\n\n${summaryLines}`;
  return { content, hints, total: matrix.length, shown: Math.min(matrix.length, maxResults) };
}

function buildWorkflowGapOutput(
  services: ServiceItem[],
  triggeredServiceIds: Set<string>,
  teamMap: Record<string, string>,
  degraded: string[],
): { content: string; hints: string[]; total: number; shown: number } {
  const matrix = computeWorkflowGapMatrix(services, triggeredServiceIds, teamMap);
  const maxResults = getMaxResults("detailed");
  const shownRows = matrix.slice(0, maxResults);
  const headers = ["Service", "Team", "Has Workflow Trigger", "Gap Status"];
  const rows: Record<string, string>[] = shownRows.map((r) => ({
    "Service": r.serviceName,
    "Team": r.teamName,
    "Has Workflow Trigger": r.hasTrigger ? "Yes" : "No",
    "Gap Status": r.gapStatus,
  }));
  const gapCount = matrix.filter((s) => !s.hasTrigger).length;
  const coveredCount = matrix.filter((s) => s.hasTrigger).length;
  const covPct = matrix.length > 0
    ? Math.round((coveredCount / matrix.length) * 100) + "%"
    : "0%";
  const summaryLines = [
    `Total Services: ${matrix.length}`,
    `Covered: ${coveredCount}`,
    `Gaps: ${gapCount}`,
    `Coverage: ${covPct}`,
  ].join("\n");
  const hints = [...STATIC_HINTS];
  if (gapCount > 0) hints.push(`${gapCount} services have no incident workflow triggers — automated response sequences will not fire for incidents on these services.`);
  if (covPct === "100%") hints.push("All analyzed services have automation coverage configured for the selected mode.");
  if (degraded.length > 0) hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  const content = `## Workflow Trigger Gap Report\n\n${formatCSV(headers, rows)}\n\n## Summary\n\n${summaryLines}`;
  return { content, hints, total: matrix.length, shown: Math.min(matrix.length, maxResults) };
}

// ─── Handler ──────────────────────────────────────────────────────

export const automationCoverageAuditHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<PagerDutyClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as AutomationCoverageAuditParams;
  validateRequiredString(params.mode, "mode");

  // Step 1: Fetch all in parallel (Tier C)
  const [r1, r2, r3, r4, r5] = await Promise.allSettled([
    fetchRulesets(ctx),
    fetchOrchestrations(ctx),
    fetchServices(ctx, params),
    fetchTeams(ctx),
    fetchTriggers(ctx),
  ]);

  // Step 2: Extract data — Service is always CRITICAL
  if (r3.status === "rejected") throw r3.reason;

  const degraded: string[] = [];
  const rulesets = r1.status === "fulfilled" ? r1.value.rulesets : [];
  if (r1.status === "rejected") degraded.push("Ruleset");
  const orchestrations = r2.status === "fulfilled" ? r2.value.orchestrations : [];
  if (r2.status === "rejected") degraded.push("EventOrchestration");
  const services = r3.value.services;
  const teams = r4.status === "fulfilled" ? r4.value.teams : [];
  if (r4.status === "rejected") degraded.push("Team");
  const triggers = r5.status === "fulfilled" ? r5.value.triggers : [];
  if (r5.status === "rejected") degraded.push("IncidentWorkflow");

  // t1: Filter services by team_id if provided
  const filteredServices = params.team_id
    ? services.filter((s) => s.team?.id === params.team_id)
    : services;

  if (filteredServices.length === 0) throw noDataError("Service", "audit query");

  // t2: Build team name lookup map
  const teamMap = teams.reduce<Record<string, string>>((acc, t) => { acc[t.id] = t.name; return acc; }, {});

  // t3: Build routing index (rulesetTeams, orchestrationTeams)
  const rulesetTeams = new Set(rulesets.map((r) => r.team?.id).filter((id): id is string => id != null));
  const orchestrationTeams = new Set(orchestrations.map((o) => o.team?.id).filter((id): id is string => id != null));

  // t4: Build triggered service IDs set
  const triggeredServiceIds = new Set<string>();
  for (const t of triggers) {
    if (t.service?.id) triggeredServiceIds.add(t.service.id);
  }

  // Step 3: Compute matrix + format output by mode
  const teamCount = new Set(filteredServices.map((s) => s.team?.id).filter((id): id is string => id != null)).size;
  const contextLine = `Automation coverage audit | mode: ${params.mode} | ${filteredServices.length} services analyzed across ${teamCount} teams`;

  const budget = getTokenBudget("detailed", ctx.env);
  const output =
    params.mode === "routing_coverage"
      ? buildRoutingCoverageOutput(filteredServices, rulesetTeams, orchestrationTeams, teamMap, degraded)
      : buildWorkflowGapOutput(filteredServices, triggeredServiceIds, teamMap, degraded);

  const fullContent = `${contextLine}\n\n${output.content}`;
  const { content: trimmed, pagination } = enforceTokenBudget(fullContent, budget, output.total, output.shown, 0);

  return { content: trimmed, hints: output.hints, pagination };
};

void AutomationCoverageAuditInput;
