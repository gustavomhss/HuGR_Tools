import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { EscalationPolicyAuditInput } from "./schema.js";
import type {
  EscalationPolicyAuditParams,
  EscalationPolicyDetail,
  ServiceItem,
  ReplacementCandidateWithCount,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/pagerduty-output.js";
import { noDataError, validateRequiredString } from "../../adapter/pagerduty-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchStalePolicy(
  ctx: ToolContext<PagerDutyClient>,
  policyId: string,
): Promise<{ escalation_policy: EscalationPolicyDetail }> {
  return ctx.provider.get<{ escalation_policy: EscalationPolicyDetail }>(
    `/escalation_policies/${policyId}`,
    {},
  );
}

async function fetchServices(
  ctx: ToolContext<PagerDutyClient>,
  params: { teamId?: string; query?: string },
): Promise<{ services: ServiceItem[]; more: boolean; total: number }> {
  const queryParams: Record<string, string> = {};
  if (params.teamId) queryParams["team_ids[]"] = params.teamId;
  if (params.query) queryParams["query"] = params.query;
  queryParams["include[]"] = "escalation_policies";
  return ctx.provider.get<{ services: ServiceItem[]; more: boolean; total: number }>(
    "/services",
    queryParams,
  );
}

async function fetchEscalationPolicies(
  ctx: ToolContext<PagerDutyClient>,
  teamId?: string,
): Promise<{ escalation_policies: EscalationPolicyDetail[]; more: boolean; total: number }> {
  const queryParams: Record<string, string> = {};
  if (teamId) queryParams["team_ids[]"] = teamId;
  return ctx.provider.get<{
    escalation_policies: EscalationPolicyDetail[];
    more: boolean;
    total: number;
  }>("/escalation_policies", queryParams);
}

async function fetchServiceDetail(
  ctx: ToolContext<PagerDutyClient>,
  serviceId: string,
): Promise<{ service: ServiceItem }> {
  return ctx.provider.get<{ service: ServiceItem }>(`/services/${serviceId}`, {});
}

// ─── Format helpers ───────────────────────────────────────────────

function formatStalePolicySummary(policy: EscalationPolicyDetail, teamName: string): string {
  return [
    "## Stale Policy Summary",
    `ID: ${policy.id}`,
    `Name: ${policy.name}`,
    `Description: ${policy.description || "—"}`,
    `Team: ${teamName}`,
    `Escalation Rules: ${policy.escalation_rules.length}`,
    `Loops: ${policy.num_loops}`,
  ].join("\n");
}

function formatAffectedServicesSection(services: ServiceItem[], maxResults: number): string {
  const shown = services.slice(0, maxResults);
  if (shown.length === 0) return "## Affected Services\n(none)";
  const headers = ["Service Name", "Service ID", "Status", "Escalation Policy", "Created At"];
  const rows: Record<string, string>[] = shown.map((s) => ({
    "Service Name": s.name,
    "Service ID": s.id,
    "Status": s.status,
    "Escalation Policy": s.escalation_policy.name,
    "Created At": s.created_at,
  }));
  return `## Affected Services\n${formatCSV(headers, rows)}`;
}

function formatReplacementCandidatesSection(candidates: ReplacementCandidateWithCount[]): string {
  if (candidates.length === 0) return "## Replacement Candidates\n(none)";
  const headers = ["Policy Name", "Policy ID", "Team", "Escalation Rules"];
  const rows: Record<string, string>[] = candidates.map((p) => ({
    "Policy Name": p.name,
    "Policy ID": p.id,
    "Team": p.teams[0]?.name ?? "—",
    "Escalation Rules": String(p.escalation_rule_count),
  }));
  return `## Replacement Candidates\n${formatCSV(headers, rows)}`;
}

// ─── Handler ──────────────────────────────────────────────────────

export const escalationPolicyAuditHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<PagerDutyClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as EscalationPolicyAuditParams;
  validateRequiredString(params.stale_policy_id, "stale_policy_id");

  // ── Step 1: Fetch stale policy (c1 — CRITICAL, sequential) ──────
  const c1Response = await fetchStalePolicy(ctx, params.stale_policy_id);
  const stalePolicy = c1Response.escalation_policy;
  const teamId = params.team_id ?? stalePolicy.teams[0]?.id;

  // ── Step 2: Fetch services + replacement policies (c2+c3 — parallel) ──
  const [servicesResult, policiesResult] = await Promise.allSettled([
    fetchServices(ctx, { teamId, query: params.query }),
    fetchEscalationPolicies(ctx, teamId),
  ]);

  const degraded: string[] = [];

  if (servicesResult.status === "rejected") {
    throw noDataError("Service", `services for policy ${params.stale_policy_id}`);
  }
  if (policiesResult.status === "rejected") {
    degraded.push("EscalationPolicies");
  }

  const allServices = servicesResult.value.services ?? [];
  const allPolicies =
    policiesResult.status === "fulfilled"
      ? (policiesResult.value.escalation_policies ?? [])
      : [];

  // t2: Filter affected services
  const affectedServices = allServices.filter(
    (s) => s.escalation_policy.id === params.stale_policy_id,
  );

  // t3: Sort by name ASC (case-insensitive)
  const sortedAffected = [...affectedServices].sort((a, b) =>
    a.name.toLowerCase().localeCompare(b.name.toLowerCase()),
  );

  // ── Step 3: Fetch first affected service detail (c4 — ENRICHMENT) ──
  let serviceDetail: ServiceItem | null = null;
  if (sortedAffected.length > 0) {
    try {
      const c4Response = await fetchServiceDetail(ctx, sortedAffected[0]!.id);
      serviceDetail = c4Response.service ?? null;
    } catch {
      // ENRICHMENT — degrade gracefully, no enrichment applied
    }
  }

  // t4: Enrich first affected service with c4 data
  const enrichedAffected: ServiceItem[] = sortedAffected.map((s, i) => {
    if (i === 0 && serviceDetail !== null && serviceDetail.id === s.id) {
      return serviceDetail;
    }
    return s;
  });

  // t5: Filter replacement candidates (exclude stale policy)
  const replacementCandidates = allPolicies.filter((p) => p.id !== params.stale_policy_id);

  // t6: Compute escalation_rule_count for each candidate
  const replacementCandidatesWithCount: ReplacementCandidateWithCount[] = replacementCandidates.map(
    (p) => ({ ...p, escalation_rule_count: p.escalation_rules.length }),
  );

  // ── Step 4: Format output ───────────────────────────────────────
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const teamName = stalePolicy.teams[0]?.name ?? params.team_id ?? "unknown";
  const affectedCount = enrichedAffected.length;

  const contextLine =
    `Policy '${stalePolicy.name}' has ${affectedCount} affected service(s) — ` +
    `${replacementCandidatesWithCount.length} replacement candidate(s) available for team '${teamName}'`;

  const content = [
    contextLine,
    "",
    formatStalePolicySummary(stalePolicy, teamName),
    "",
    formatAffectedServicesSection(enrichedAffected, maxResults),
    "",
    formatReplacementCandidatesSection(replacementCandidatesWithCount),
  ].join("\n");

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, affectedCount, Math.min(affectedCount, maxResults), 0,
  );

  // ── Step 5: Hints ───────────────────────────────────────────────
  const hints: string[] = [
    "Service status values: active, warning, critical, maintenance, disabled.",
    "A service's escalation policy determines which team is paged when an incident is triggered.",
    "Escalation policy reassignment requires a PUT /services/{id} call with the updated escalation_policy.id field (not performed by this tool — audit only).",
    "Policies with no team association are account-wide and will not appear as team-filtered replacement candidates.",
  ];

  if (affectedCount === 0) {
    hints.push(
      `No services are currently assigned to policy '${stalePolicy.name}'. The policy may have already been migrated.`,
    );
  }
  if (affectedCount > 0 && replacementCandidatesWithCount.length === 0) {
    hints.push(
      `${affectedCount} affected service(s) found but no replacement candidates are available for team '${teamName}'. Create a new escalation policy for this team or expand the search by omitting the team_id filter.`,
    );
  }
  if (replacementCandidatesWithCount.length > 0) {
    hints.push(
      `${replacementCandidatesWithCount.length} replacement candidate(s) available for team '${teamName}'. Review escalation rules count before reassigning.`,
    );
  }
  if (affectedCount > 0) {
    hints.push(
      `${affectedCount} service(s) still reference the stale policy '${stalePolicy.name}'. Each must be updated individually via PUT /services/{id}.`,
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};

void EscalationPolicyAuditInput;
