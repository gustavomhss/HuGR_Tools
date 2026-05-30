import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { StandardsComplianceReportInput } from "./schema.js";
import type {
  StandardsComplianceReportParams,
  StandardItem,
  ScoreItem,
  ServiceMeta,
  ScoredService,
  ScoreStandard,
  TeamItem,
  StandardsApiResponse,
  ScoresApiResponse,
  ServicesApiResponse,
  TeamsApiResponse,
} from "./types.js";
import {
  formatCSV,
  enforceTokenBudget,
  getTokenBudget,
  getMaxResults,
} from "../../adapter/pagerduty-output.js";
import { noDataError, validateRequiredString } from "../../adapter/pagerduty-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchStandards(ctx: ToolContext<PagerDutyClient>): Promise<StandardsApiResponse> {
  return ctx.provider.get<StandardsApiResponse>("/standards", {});
}

async function fetchScores(
  ctx: ToolContext<PagerDutyClient>,
  resourceType: string,
): Promise<ScoresApiResponse> {
  return ctx.provider.get<ScoresApiResponse>(
    `/standards/scores/${resourceType}`,
    {},
  );
}

async function fetchServices(
  ctx: ToolContext<PagerDutyClient>,
  teamId?: string,
): Promise<ServicesApiResponse> {
  const queryParams: Record<string, string> = {};
  if (teamId) queryParams["team_ids[]"] = teamId;
  return ctx.provider.get<ServicesApiResponse>("/services", queryParams);
}

async function fetchTeams(ctx: ToolContext<PagerDutyClient>): Promise<TeamsApiResponse> {
  return ctx.provider.get<TeamsApiResponse>("/teams", {});
}

// ─── Build helpers ───────────────────────────────────────────────

function buildStandardsMap(standards: StandardItem[]): Map<string, StandardItem> {
  return new Map(standards.filter((s) => s.active).map((s) => [s.id, s]));
}

function buildServiceMap(services: ServiceMeta[]): Map<string, ServiceMeta> {
  return new Map(services.map((s) => [s.id, s]));
}

function buildTeamMap(teams: TeamItem[]): Map<string, string> {
  return new Map(teams.map((t) => [t.id, t.name]));
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeScoredServices(
  scores: ScoreItem[],
  serviceMap: Map<string, ServiceMeta>,
  teamMap: Map<string, string>,
  params: { team_id?: string; min_score_pct: number },
): ScoredService[] {
  const filtered =
    params.team_id && serviceMap.size > 0
      ? scores.filter((s) =>
          serviceMap.get(s.resource_id)?.teams.some((t) => t.id === params.team_id),
        )
      : scores;

  const scored: ScoredService[] = filtered.map((s) => {
    const meta = serviceMap.get(s.resource_id);
    const service_name = meta?.name ?? s.resource_name;
    const team_names = meta
      ? meta.teams.map((t) => teamMap.get(t.id) ?? t.summary ?? "Unknown Team")
      : ["Unknown Team"];
    const compliance_pct =
      s.score.total > 0
        ? Math.round((s.score.passing / s.score.total) * 100)
        : 0;
    const is_compliant = compliance_pct >= params.min_score_pct;
    const failing_standards = s.standards.filter((st) => st.active && st.status === "fail");
    return {
      resource_id: s.resource_id,
      service_name,
      team_names,
      score: s.score,
      standards: s.standards,
      compliance_pct,
      is_compliant,
      failing_standards,
    };
  });

  return scored.sort((a, b) => a.compliance_pct - b.compliance_pct);
}

// ─── Output formatters ───────────────────────────────────────────

function formatKvSummary(
  totalServices: number,
  compliantCount: number,
  nonCompliantCount: number,
  accountPct: number,
  minScorePct: number,
): string {
  return [
    `## Account Compliance Summary`,
    `Total Services: ${totalServices}`,
    `Compliant: ${compliantCount}`,
    `Non-Compliant: ${nonCompliantCount}`,
    `Account Compliance: ${accountPct}%`,
    `Threshold: ${minScorePct}%`,
  ].join("\n");
}

function formatThreshold(nonCompliant: ScoredService[], maxResults: number): string {
  if (nonCompliant.length === 0) {
    return "All services meet the compliance threshold.";
  }
  const shown = nonCompliant.slice(0, maxResults);
  const headers = ["Service", "Team(s)", "Passing", "Total", "Compliance %", "Failing Standards"];
  const rows: Record<string, string>[] = shown.map((s) => ({
    "Service": s.service_name,
    "Team(s)": s.team_names.join(", "),
    "Passing": String(s.score.passing),
    "Total": String(s.score.total),
    "Compliance %": `${s.compliance_pct}%`,
    "Failing Standards": s.failing_standards.map((f: ScoreStandard) => f.name).join(", "),
  }));
  return `## Non-Compliant Services\n${formatCSV(headers, rows)}`;
}

function formatQbr(
  scoredServices: ScoredService[],
  standardsMap: Map<string, StandardItem>,
  maxResults: number,
): string {
  const summaries = Array.from(standardsMap.values()).map((std) => {
    const withStd = scoredServices.filter((s) =>
      s.standards.some((st) => st.id === std.id),
    );
    const passCount = withStd.filter((s) =>
      s.standards.some((st) => st.id === std.id && st.status === "pass"),
    ).length;
    const passRatePct =
      withStd.length > 0 ? Math.round((passCount / withStd.length) * 100) : 0;
    return {
      name: std.name,
      description: std.description,
      pass_count: passCount,
      total: withStd.length,
      pass_rate_pct: passRatePct,
    };
  });
  const shown = summaries.slice(0, maxResults);
  const headers = ["Standard", "Description", "Passing Services", "Total Services", "Pass Rate %"];
  const rows: Record<string, string>[] = shown.map((s) => ({
    "Standard": s.name,
    "Description": s.description,
    "Passing Services": String(s.pass_count),
    "Total Services": String(s.total),
    "Pass Rate %": `${s.pass_rate_pct}%`,
  }));
  return `## Standards Pass Rates (QBR Summary)\n${formatCSV(headers, rows)}`;
}

function formatRemediation(nonCompliant: ScoredService[], maxResults: number): string {
  if (nonCompliant.length === 0) {
    return "All services meet the compliance threshold.";
  }
  const byTeam = new Map<string, ScoredService[]>();
  for (const s of nonCompliant) {
    const teamKey = s.team_names[0] ?? "Unassigned";
    const existing = byTeam.get(teamKey) ?? [];
    existing.push(s);
    byTeam.set(teamKey, existing);
  }
  const sorted = Array.from(byTeam.entries()).sort(([a], [b]) => a.localeCompare(b));
  const allRows: Record<string, string>[] = [];
  for (const [teamName, services] of sorted) {
    const sortedSvcs = [...services].sort((a, b) => a.compliance_pct - b.compliance_pct);
    for (const s of sortedSvcs) {
      allRows.push({
        "Service": s.service_name,
        "Team": teamName,
        "Compliance %": `${s.compliance_pct}%`,
        "Failing Standards": s.failing_standards.map((f: ScoreStandard) => f.name).join(", "),
      });
    }
  }
  const shown = allRows.slice(0, maxResults);
  const headers = ["Service", "Team", "Compliance %", "Failing Standards"];
  return `## Remediation by Team\n${formatCSV(headers, shown)}`;
}

// ─── Handler ─────────────────────────────────────────────────────

export const standardsComplianceReportHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<PagerDutyClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as StandardsComplianceReportParams;
  validateRequiredString(params.mode, "mode");

  // 1. Fetch — CRITICAL: c1, c2 | ENRICHMENT: c3, c4
  const [r1, r2, r3, r4] = await Promise.allSettled([
    fetchStandards(ctx),
    fetchScores(ctx, params.resource_type ?? "technical_services"),
    fetchServices(ctx, params.team_id),
    fetchTeams(ctx),
  ]);

  if (r1.status === "rejected") throw r1.reason;
  if (r2.status === "rejected") throw r2.reason;

  const standardsRaw = r1.value.standards ?? [];
  const scoresRaw = r2.value.scores ?? [];
  const servicesRaw = r3.status === "fulfilled" ? (r3.value.services ?? []) : [];
  const teamsRaw = r4.status === "fulfilled" ? (r4.value.teams ?? []) : [];

  const degraded: string[] = [];
  if (r3.status === "rejected") degraded.push("Service");
  if (r4.status === "rejected") degraded.push("Team");

  if (standardsRaw.length === 0) throw noDataError("Standard", "compliance report");
  if (scoresRaw.length === 0) throw noDataError("Score", "standards/scores API");

  // 2. Transform (t1–t6)
  const standardsMap = buildStandardsMap(standardsRaw);
  const serviceMap = buildServiceMap(servicesRaw);
  const teamMap = buildTeamMap(teamsRaw);
  const minScorePct = params.min_score_pct ?? 80;

  const scoredServices = computeScoredServices(scoresRaw, serviceMap, teamMap, {
    team_id: params.team_id,
    min_score_pct: minScorePct,
  });

  // 3. Stats
  const totalServices = scoredServices.length;
  const compliantCount = scoredServices.filter((s) => s.is_compliant).length;
  const nonCompliantCount = totalServices - compliantCount;
  const accountPct = totalServices > 0 ? Math.round((compliantCount / totalServices) * 100) : 0;
  const mode = params.mode;
  const resourceType = params.resource_type ?? "technical_services";
  const nonCompliant = scoredServices.filter((s) => !s.is_compliant);

  // 4. Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");

  const contextLine = `Standards compliance report — mode: ${mode} | resource_type: ${resourceType} | ${totalServices} services analyzed | ${compliantCount} compliant (${accountPct}% pass rate) | threshold: ${minScorePct}%`;
  const kvSummary = formatKvSummary(totalServices, compliantCount, nonCompliantCount, accountPct, minScorePct);

  let mainSection: string;
  let tableTotal: number;
  if (mode === "QBR_SUMMARY") {
    mainSection = formatQbr(scoredServices, standardsMap, maxResults);
    tableTotal = standardsMap.size;
  } else if (mode === "REMEDIATION") {
    mainSection = formatRemediation(nonCompliant, maxResults);
    tableTotal = nonCompliant.length;
  } else {
    mainSection = formatThreshold(nonCompliant, maxResults);
    tableTotal = nonCompliant.length;
  }

  const content = `${contextLine}\n\n${mainSection}\n\n${kvSummary}`;
  const shownCount = Math.min(tableTotal, maxResults);
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, tableTotal, shownCount, 0,
  );

  // 5. Hints
  const hints: string[] = [
    "Standards scores reflect the ratio of passing active standards to total active standards per service. A compliance_pct of 100% means all active standards pass for that service.",
    "Supported resource_type value: 'technical_services' (default). Other resource types may be introduced by PagerDuty in future API versions.",
    "Only active standards (active === true) contribute to compliance scoring. Inactive standards are excluded from pass/fail computation.",
  ];

  if (nonCompliantCount > 0) {
    hints.push(`${nonCompliantCount} service(s) fall below the ${minScorePct}% compliance threshold and are included in this report.`);
  }

  if (mode === "REMEDIATION") {
    const totalFailingInstances = nonCompliant.reduce((sum, s) => sum + s.failing_standards.length, 0);
    if (totalFailingInstances > 0) {
      hints.push(`${totalFailingInstances} standard failure(s) across ${nonCompliant.length} service(s) require remediation. Review the table below and assign by team.`);
    }
  }

  if (mode === "QBR_SUMMARY" && accountPct < minScorePct) {
    hints.push(`Account-wide compliance (${accountPct}%) is below the ${minScorePct}% threshold. Escalate to the reliability program management team.`);
  }

  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable. Team names may display as 'Unknown Team'. Compliance scores are still accurate, sourced from the Standards API resource_name.`);
  }

  return { content: trimmed, hints, pagination };
};

void StandardsComplianceReportInput;
