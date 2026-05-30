import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { OncallProgramHealthAuditInput } from "./schema.js";
import type { OncallProgramHealthAuditParams } from "./types.js";
import type {
  Team,
  EscalationPolicyData,
  Schedule,
  User,
  ComplianceResult,
  ComplianceSummary,
  BurdenEntry,
  BurdenSummary,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/pagerduty-output.js";
import { noDataError, validateRequiredString } from "../../adapter/pagerduty-errors.js";

// ─── Internal accumulator type ───────────────────────────────────

interface UserAccum {
  total_hours: number;
  fallback_name: string;
  schedules: Map<string, { schedule_name: string; shift_hours: number }>;
}

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchTeams(ctx: ToolContext<PagerDutyClient>): Promise<{ teams: Team[] }> {
  return ctx.provider.get<{ teams: Team[] }>("/teams", { limit: "100" });
}

async function fetchEscalationPolicies(
  ctx: ToolContext<PagerDutyClient>,
  params: OncallProgramHealthAuditParams,
): Promise<{ escalation_policies: EscalationPolicyData[] }> {
  const queryParams: Record<string, string> = { limit: "100" };
  if (params.team_id) queryParams["team_ids[]"] = params.team_id;
  return ctx.provider.get<{ escalation_policies: EscalationPolicyData[] }>(
    "/escalation_policies",
    queryParams,
  );
}

async function fetchEscalationPolicyDetail(
  ctx: ToolContext<PagerDutyClient>,
  policyId: string,
): Promise<{ escalation_policy: EscalationPolicyData }> {
  return ctx.provider.get<{ escalation_policy: EscalationPolicyData }>(
    `/escalation_policies/${policyId}`,
  );
}

async function fetchSchedules(
  ctx: ToolContext<PagerDutyClient>,
  params: OncallProgramHealthAuditParams,
): Promise<{ schedules: Schedule[] }> {
  const queryParams: Record<string, string> = { limit: "100" };
  if (params.team_id) queryParams["team_ids[]"] = params.team_id;
  return ctx.provider.get<{ schedules: Schedule[] }>("/schedules", queryParams);
}

async function fetchUsers(
  ctx: ToolContext<PagerDutyClient>,
  params: OncallProgramHealthAuditParams,
): Promise<{ users: User[] }> {
  const queryParams: Record<string, string> = { limit: "100" };
  if (params.team_id) queryParams["team_ids[]"] = params.team_id;
  return ctx.provider.get<{ users: User[] }>("/users", queryParams);
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeComplianceResults(
  policyDetails: EscalationPolicyData[],
  teamsMap: Map<string, string>,
): ComplianceResult[] {
  const results = policyDetails.map((policy) => {
    const hasRules = policy.escalation_rules.length > 0;
    const allRulesHaveTargets = policy.escalation_rules.every((r) => r.targets.length > 0);
    const isCompliant = hasRules && allRulesHaveTargets;

    let non_compliant_reason: string | null = null;
    if (!hasRules) {
      non_compliant_reason = "no_escalation_rules";
    } else if (!allRulesHaveTargets) {
      non_compliant_reason = "empty_rule_targets";
    }

    const firstTeamId = policy.teams[0]?.id;
    const owning_team_name = firstTeamId ? (teamsMap.get(firstTeamId) ?? "Unowned") : "Unowned";
    const services_count = policy.services ? policy.services.length : 0;

    return {
      policy_id: policy.id,
      policy_name: policy.name,
      compliance_status: isCompliant ? "COMPLIANT" : "NON_COMPLIANT",
      non_compliant_reason,
      owning_team_name,
      escalation_rules_count: policy.escalation_rules.length,
      services_count,
    };
  });

  return results.sort((a, b) => {
    const teamCmp = a.owning_team_name.localeCompare(b.owning_team_name);
    return teamCmp !== 0 ? teamCmp : a.compliance_status.localeCompare(b.compliance_status);
  });
}

function computeComplianceSummary(results: ComplianceResult[]): ComplianceSummary {
  const total_policies = results.length;
  const compliant_count = results.filter((p) => p.compliance_status === "COMPLIANT").length;
  const non_compliant_count = total_policies - compliant_count;
  const unowned_count = results.filter((p) => p.owning_team_name === "Unowned").length;
  const compliance_rate_pct =
    total_policies > 0 ? Math.round((compliant_count / total_policies) * 100) : 0;
  return { total_policies, compliant_count, non_compliant_count, unowned_count, compliance_rate_pct };
}

function computeBurdenResults(
  schedules: Schedule[],
  usersMap: Map<string, { name: string; email: string }>,
  lookbackDays: number,
): BurdenEntry[] {
  const accumulator = new Map<string, UserAccum>();
  const windowStart = new Date(Date.now() - lookbackDays * 86400 * 1000);

  for (const schedule of schedules) {
    for (const layer of schedule.schedule_layers) {
      if (layer.rotation_turn_length_seconds <= 0 || layer.users.length === 0) continue;
      const shiftHoursPerTurn = layer.rotation_turn_length_seconds / 3600;
      const layerStart = new Date(layer.start);
      const effectiveStart = layerStart > windowStart ? layerStart : windowStart;
      const daysActive = Math.max(0, (Date.now() - effectiveStart.getTime()) / 86400000);
      const cyclesInWindow = daysActive / (layer.rotation_turn_length_seconds / 86400);
      const userShiftHours = (cyclesInWindow * shiftHoursPerTurn) / layer.users.length;

      for (const userRef of layer.users) {
        if (!accumulator.has(userRef.id)) {
          accumulator.set(userRef.id, {
            total_hours: 0,
            fallback_name: userRef.summary,
            schedules: new Map(),
          });
        }
        const accum = accumulator.get(userRef.id)!;
        accum.total_hours += userShiftHours;
        const existing = accum.schedules.get(schedule.id);
        if (existing) {
          existing.shift_hours += userShiftHours;
        } else {
          accum.schedules.set(schedule.id, { schedule_name: schedule.name, shift_hours: userShiftHours });
        }
      }
    }
  }

  const results: BurdenEntry[] = [];
  for (const [userId, accum] of accumulator) {
    const userInfo = usersMap.get(userId);
    const schedulesList = Array.from(accum.schedules.entries()).map(([sid, s]) => ({
      schedule_id: sid,
      schedule_name: s.schedule_name,
      shift_hours: Math.round(s.shift_hours * 10) / 10,
    }));
    results.push({
      user_id: userId,
      user_name: userInfo ? userInfo.name : accum.fallback_name,
      user_email: userInfo ? userInfo.email : "",
      total_shift_hours: Math.round(accum.total_hours * 10) / 10,
      schedule_count: accum.schedules.size,
      schedules_list: schedulesList,
    });
  }

  return results.sort((a, b) => b.total_shift_hours - a.total_shift_hours);
}

function computeBurdenSummary(results: BurdenEntry[]): BurdenSummary {
  const total_engineers = results.length;
  if (total_engineers === 0) {
    return { total_engineers: 0, mean_shift_hours: 0, median_shift_hours: 0, overloaded_count: 0, high_burden_engineers: [] };
  }
  const totalHours = results.reduce((sum, u) => sum + u.total_shift_hours, 0);
  const mean_shift_hours = Math.round((totalHours / total_engineers) * 10) / 10;

  const sorted = [...results].sort((a, b) => a.total_shift_hours - b.total_shift_hours);
  const mid = Math.floor(sorted.length / 2);
  const median_shift_hours =
    sorted.length % 2 !== 0
      ? sorted[mid]!.total_shift_hours
      : Math.round(((sorted[mid - 1]!.total_shift_hours + sorted[mid]!.total_shift_hours) / 2) * 10) / 10;

  const highBurden = results.filter((u) => u.total_shift_hours > 2 * median_shift_hours);
  return {
    total_engineers,
    mean_shift_hours,
    median_shift_hours,
    overloaded_count: highBurden.length,
    high_burden_engineers: highBurden.map((u) => u.user_name),
  };
}

// ─── Format helpers ──────────────────────────────────────────────

function formatComplianceOutput(
  summary: ComplianceSummary,
  results: ComplianceResult[],
  teamFilter: string | undefined,
  budget: number,
  maxResults: number,
  pageOffset: number = 0,
): { content: string; pagination: import("../../types/index.js").PaginationInfo | undefined; nextCursor?: string } {
  const contextLine = `On-Call Program Health Audit | mode: compliance_audit | ${summary.total_policies} EscalationPolicies audited | team_filter: ${teamFilter ?? "all"}`;
  const kvLines = [
    `Total Policies: ${summary.total_policies}`,
    `Compliant: ${summary.compliant_count}`,
    `Non-Compliant: ${summary.non_compliant_count}`,
    `Unowned: ${summary.unowned_count}`,
    `Compliance Rate: ${summary.compliance_rate_pct}%`,
  ].join("\n");

  const sliced = results.slice(pageOffset, pageOffset + maxResults);
  let tableSection: string;
  if (results.length === 0) {
    tableSection = "No escalation policies found for EscalationPolicy in this account.";
  } else {
    const headers = ["Policy Name", "Team", "Status", "Rules", "Services", "Issue"];
    const rows: Record<string, string>[] = sliced.map((r) => ({
      "Policy Name": r.policy_name,
      "Team": r.owning_team_name,
      "Status": r.compliance_status,
      "Rules": String(r.escalation_rules_count),
      "Services": String(r.services_count),
      "Issue": r.non_compliant_reason ?? "",
    }));
    tableSection = formatCSV(headers, rows);
  }

  const content = `${contextLine}\n\n## Audit Summary\n${kvLines}\n\n## Escalation Policy Compliance\n${tableSection}`;
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, results.length, sliced.length, pageOffset);
  const nextOffset = pageOffset + sliced.length;
  const nextCursor = nextOffset < results.length
    ? Buffer.from(JSON.stringify({ offset: nextOffset })).toString("base64")
    : undefined;
  return { content: trimmed, pagination, nextCursor };
}

function formatBurdenOutput(
  summary: BurdenSummary,
  results: BurdenEntry[],
  params: OncallProgramHealthAuditParams,
  budget: number,
  maxResults: number,
  pageOffset: number = 0,
): { content: string; pagination: import("../../types/index.js").PaginationInfo | undefined; nextCursor?: string } {
  const contextLine = `On-Call Program Health Audit | mode: burden_investigation | ${summary.total_engineers} engineers | team_filter: ${params.team_id ?? "all"}`;
  const highBurdenStr = summary.high_burden_engineers.join(", ") || "none";
  const kvLines = [
    `Total Engineers: ${summary.total_engineers}`,
    `Mean Shift Hours: ${summary.mean_shift_hours}h`,
    `Median Shift Hours: ${summary.median_shift_hours}h`,
    `Overloaded (>2x median): ${summary.overloaded_count}`,
    `High-Burden Engineers: ${highBurdenStr}`,
  ].join("\n");

  const sliced = results.slice(pageOffset, pageOffset + maxResults);
  let tableSection: string;
  if (results.length === 0) {
    tableSection = "No engineer burden data found.";
  } else {
    const headers = ["Engineer", "Email", "Total Hours", "Schedules", "Schedules Detail"];
    const rows: Record<string, string>[] = sliced.map((r) => ({
      "Engineer": r.user_name,
      "Email": r.user_email,
      "Total Hours": `${r.total_shift_hours}h`,
      "Schedules": String(r.schedule_count),
      "Schedules Detail": r.schedules_list.map((s) => `${s.schedule_name}(${s.shift_hours}h)`).join("; "),
    }));
    tableSection = formatCSV(headers, rows);
  }

  const title = `Engineer Rotation Burden (${params.lookback_days}-day)`;
  const content = `${contextLine}\n\n## Burden Investigation Summary\n${kvLines}\n\n## ${title}\n${tableSection}`;
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, results.length, sliced.length, pageOffset);
  const nextOffset = pageOffset + sliced.length;
  const nextCursor = nextOffset < results.length
    ? Buffer.from(JSON.stringify({ offset: nextOffset })).toString("base64")
    : undefined;
  return { content: trimmed, pagination, nextCursor };
}

// ─── Handler ─────────────────────────────────────────────────────

export const oncallProgramHealthAuditHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<PagerDutyClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as OncallProgramHealthAuditParams;
  validateRequiredString(params.mode, "mode");

  if (params.mode !== "compliance_audit" && params.mode !== "burden_investigation") {
    throw noDataError("Audit Mode", `invalid: ${params.mode} — must be compliance_audit or burden_investigation`);
  }

  // Step 1: Fetch c1, c2, c4, c5 in parallel (all have no dependencies)
  const [r1, r2, r4, r5] = await Promise.allSettled([
    fetchTeams(ctx),
    fetchEscalationPolicies(ctx, params),
    fetchSchedules(ctx, params),
    fetchUsers(ctx, params),
  ]);

  const degraded: string[] = [];
  if (r1.status === "rejected") degraded.push("Team");
  if (r2.status === "rejected") throw noDataError("EscalationPolicy", "escalation policy list fetch failed");
  if (r4.status === "rejected") degraded.push("Schedule");
  if (r5.status === "rejected") degraded.push("User");

  const teamsData = r1.status === "fulfilled" ? r1.value.teams : [];
  const policies = r2.status === "fulfilled" ? r2.value.escalation_policies : [];
  const schedulesData = r4.status === "fulfilled" ? r4.value.schedules : [];
  const usersData = r5.status === "fulfilled" ? r5.value.users : [];

  // t1: Build teams_map
  const teamsMap = new Map<string, string>();
  for (const team of teamsData) teamsMap.set(team.id, team.name);

  // t2: Build users_map
  const usersMap = new Map<string, { name: string; email: string }>();
  for (const user of usersData) usersMap.set(user.id, { name: user.name, email: user.email });

  // c3: Per-policy detail fetches (compliance_audit only, depends on c2)
  let policyDetails: EscalationPolicyData[] = [];
  if (params.mode === "compliance_audit" && policies.length > 0) {
    const detailResults = await Promise.allSettled(
      policies.map((p) => fetchEscalationPolicyDetail(ctx, p.id)),
    );
    policyDetails = detailResults
      .filter(
        (r): r is PromiseFulfilledResult<{ escalation_policy: EscalationPolicyData }> =>
          r.status === "fulfilled",
      )
      .map((r) => r.value.escalation_policy);
  }

  // Decode cursor → offset
  let pageOffset = 0;
  if (params.cursor) {
    try {
      const decoded = JSON.parse(Buffer.from(params.cursor, "base64").toString("utf-8")) as { offset?: number };
      pageOffset = typeof decoded.offset === "number" ? decoded.offset : 0;
    } catch { pageOffset = 0; }
  }

  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");

  let content = "";
  let pagination: import("../../types/index.js").PaginationInfo | undefined = undefined;

  const hints: string[] = [
    "Compliance status: COMPLIANT = policy has ≥1 escalation rule with ≥1 target. NON_COMPLIANT = no rules defined, or at least one rule has no targets.",
    "Burden computation assumes equal shift distribution across all users in a rotation layer. Actual burden may differ due to overrides.",
    "Schedule layers with rotation_turn_length_seconds = 0 are excluded from burden calculation to avoid division-by-zero.",
    "Account-wide enumeration may be slow for organizations with many policies (>100). Use team_id to scope the audit.",
  ];

  // Step 2 & 3: Transform + Format based on mode (t3/t5 or t4/t6, then t7)
  if (params.mode === "compliance_audit") {
    const complianceResults = computeComplianceResults(policyDetails, teamsMap);
    const complianceSummary = computeComplianceSummary(complianceResults);
    const formatted = formatComplianceOutput(complianceSummary, complianceResults, params.team_id, budget, maxResults, pageOffset);
    content = formatted.content;
    pagination = formatted.nextCursor
      ? { ...formatted.pagination, hasMore: true, nextCursor: formatted.nextCursor }
      : formatted.pagination;

    if (complianceSummary.non_compliant_count > 0) {
      hints.push(`${complianceSummary.non_compliant_count} of ${complianceSummary.total_policies} escalation policies are NON_COMPLIANT and will not page anyone when triggered.`);
    }
    if (complianceSummary.unowned_count > 0) {
      hints.push(`${complianceSummary.unowned_count} escalation policies have no owning team — these are orphaned and require team assignment.`);
    }
    if (complianceSummary.compliance_rate_pct === 100 && complianceSummary.total_policies > 0) {
      hints.push(`All ${complianceSummary.total_policies} escalation policies are COMPLIANT — full on-call coverage confirmed.`);
    }
  } else {
    const burdenResults = computeBurdenResults(schedulesData, usersMap, params.lookback_days);
    const burdenSummary = computeBurdenSummary(burdenResults);
    const formatted = formatBurdenOutput(burdenSummary, burdenResults, params, budget, maxResults, pageOffset);
    content = formatted.content;
    pagination = formatted.nextCursor
      ? { ...formatted.pagination, hasMore: true, nextCursor: formatted.nextCursor }
      : formatted.pagination;

    if (burdenSummary.overloaded_count > 0) {
      hints.push(`${burdenSummary.overloaded_count} engineers carry >2x the median on-call burden (${burdenSummary.median_shift_hours}h) over the last ${params.lookback_days} days.`);
    }
    if (burdenResults.length === 0) {
      hints.push("No schedule data found. Verify that schedules exist for the specified team or across the account.");
    }
  }

  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable.`);
  }

  return { content, hints, pagination };
};

void OncallProgramHealthAuditInput;
