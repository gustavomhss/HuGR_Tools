import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { EscalationResolverInput } from "./schema.js";
import type {
  EscalationResolverParams,
  IncidentData,
  ServiceData,
  EscalationPolicyData,
  TeamData,
  EscalationRule,
  LeveledRule,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/pagerduty-output.js";
import { noDataError, validateRequiredString } from "../../adapter/pagerduty-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchIncident(ctx: ToolContext<PagerDutyClient>, incidentId: string): Promise<IncidentData> {
  const response = await ctx.provider.get<{ incident: IncidentData }>(`/incidents/${incidentId}`, {});
  return response.incident;
}

async function fetchService(ctx: ToolContext<PagerDutyClient>, serviceId: string): Promise<ServiceData> {
  const response = await ctx.provider.get<{ service: ServiceData }>(`/services/${serviceId}`, {});
  return response.service;
}

async function fetchEscalationPolicy(
  ctx: ToolContext<PagerDutyClient>,
  policyId: string,
): Promise<EscalationPolicyData> {
  const response = await ctx.provider.get<{ escalation_policy: EscalationPolicyData }>(
    `/escalation_policies/${policyId}`,
    {},
  );
  return response.escalation_policy;
}

async function fetchTeam(ctx: ToolContext<PagerDutyClient>, teamId: string): Promise<TeamData | null> {
  try {
    const response = await ctx.provider.get<{ team: TeamData }>(`/teams/${teamId}`, {});
    return response.team;
  } catch {
    return null;
  }
}

// ─── Compute helpers ──────────────────────────────────────────────

function computeLeveledRules(rules: EscalationRule[]): LeveledRule[] {
  return rules.map((rule, idx) => ({
    level: `Level ${idx + 1}`,
    escalation_delay_in_minutes: rule.escalation_delay_in_minutes,
    targetType: rule.targets.length > 0 ? (rule.targets[0]?.type ?? "") : "",
    targets: rule.targets.map((t) => t.summary).join(", "),
  }));
}

// ─── Format helpers ───────────────────────────────────────────────

function formatIncidentSection(inc: IncidentData): string {
  return [
    "## Incident",
    `ID: ${inc.id}`,
    `Title: ${inc.title}`,
    `Status: ${inc.status}`,
    `Urgency: ${inc.urgency}`,
    `Created At: ${inc.created_at}`,
    `Service: ${inc.service.summary}`,
    `Escalation Policy (snapshot): ${inc.escalation_policy.summary}`,
  ].join("\n");
}

function formatServiceSection(svc: ServiceData): string {
  return [
    "## Owning Service",
    `ID: ${svc.id}`,
    `Name: ${svc.name}`,
    `Status: ${svc.status}`,
    `Escalation Policy: ${svc.escalation_policy.summary}`,
  ].join("\n");
}

function formatPolicySection(policy: EscalationPolicyData): string {
  return [
    "## Escalation Policy",
    `ID: ${policy.id}`,
    `Name: ${policy.name}`,
    `Description: ${policy.description ?? "N/A"}`,
    `Num Loops: ${String(policy.num_loops)}`,
    `On-Call Handoff Notifications: ${policy.on_call_handoff_notifications}`,
    `Teams: ${policy.teams.map((t) => t.summary).join(", ") || "None"}`,
  ].join("\n");
}

function formatRulesSection(rules: LeveledRule[]): string {
  const headers = ["Level", "Escalation Delay (min)", "Target Type", "Targets"];
  const rows: Record<string, string>[] = rules.map((r) => ({
    "Level": r.level,
    "Escalation Delay (min)": String(r.escalation_delay_in_minutes),
    "Target Type": r.targetType,
    "Targets": r.targets,
  }));
  return `## Escalation Rules\n${formatCSV(headers, rows)}`;
}

function formatTeamSection(team: TeamData | null): string {
  if (!team) return "## Owning Team\nNot available";
  return [
    "## Owning Team",
    `ID: ${team.id}`,
    `Name: ${team.name}`,
    `Description: ${team.description ?? "N/A"}`,
    `Default Role: ${team.default_role}`,
    `Parent: ${team.parent ? team.parent.summary : "None"}`,
  ].join("\n");
}

// ─── Handler ──────────────────────────────────────────────────────

export const escalationResolverHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<PagerDutyClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as EscalationResolverParams;
  validateRequiredString(params.incident_id, "incident_id");

  // Step 1: Fetch data (sequential — each call depends on previous)
  const incident = await fetchIncident(ctx, params.incident_id);
  if (!incident) throw noDataError("Incident", params.incident_id);

  const service = await fetchService(ctx, incident.service.id);
  const escalationPolicy = await fetchEscalationPolicy(ctx, service.escalation_policy.id);

  // c4: ENRICHMENT — skip entirely if policy has no teams, degrade on error
  let owningTeam: TeamData | null = null;
  if (escalationPolicy.teams.length > 0) {
    const firstTeam = escalationPolicy.teams[0];
    if (firstTeam) owningTeam = await fetchTeam(ctx, firstTeam.id);
  }

  // Step 2: Transform — t5: annotate rules with level labels, collapse targets
  const leveledRules = computeLeveledRules(escalationPolicy.escalation_rules);
  const totalRules = leveledRules.length;

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const shownRules = leveledRules.slice(0, maxResults);

  const teamName = owningTeam?.name ?? "None";
  const contextLine = `Escalation chain for incident ${incident.id} (${incident.title}): ${service.name} → ${escalationPolicy.name} → ${teamName}`;
  const body = [
    formatIncidentSection(incident),
    formatServiceSection(service),
    formatPolicySection(escalationPolicy),
    formatRulesSection(shownRules),
    formatTeamSection(owningTeam),
  ].join("\n\n");
  const content = `${contextLine}\n\n${body}`;

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, Math.max(1, totalRules), Math.max(1, shownRules.length), 0,
  );

  // Step 4: Hints
  const hints: string[] = [
    "Escalation policy num_loops=0 means the policy repeats indefinitely until the incident is acknowledged.",
    "Target types in escalation_rules: 'schedule_reference' = on-call rotation schedule, 'user_reference' = direct user target.",
    "The chain follows the service's current escalation_policy assignment, which may differ from the escalation_policy snapshot on the incident object if the service was updated after incident creation.",
  ];

  if (owningTeam === null) {
    hints.push(
      `No team is associated with escalation policy '${escalationPolicy.name}'. The policy may be unowned or the team was deleted.`,
    );
  }
  if (escalationPolicy.num_loops === 0) {
    hints.push(
      `Escalation policy '${escalationPolicy.name}' loops indefinitely — the incident will keep escalating until acknowledged.`,
    );
  }
  if (incident.status === "resolved") {
    hints.push(
      `Incident ${incident.id} is already resolved. Escalation chain shown for historical reference only.`,
    );
  }
  if (escalationPolicy.escalation_rules.length === 0) {
    hints.push(
      `Escalation policy '${escalationPolicy.name}' has no escalation rules defined. No automatic escalation will occur.`,
    );
  }

  return { content: trimmed, hints, pagination };
};

void EscalationResolverInput;
