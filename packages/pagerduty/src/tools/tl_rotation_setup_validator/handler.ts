import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { RotationSetupValidatorInput } from "./schema.js";
import type { RotationSetupValidatorParams } from "./types.js";
import type {
  TeamInfo,
  UserInfo,
  ScheduleSummary,
  ScheduleDetail,
  ScheduleLayer,
  RenderedEntry,
  OverrideEntry,
  TeamsResponse,
  UsersResponse,
  SchedulesResponse,
  ScheduleDetailResponse,
  OverridesResponse,
  EscalationPolicyResponse,
  CoverageGap,
  OverrideConflict,
  EpWiring,
  RotationUser,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/pagerduty-output.js";
import { noDataError, validateRequiredString } from "../../adapter/pagerduty-errors.js";

// ─── Internal output helper type ─────────────────────────────────

interface OutputParams {
  contextLine: string;
  validatedTeam: TeamInfo;
  schedule: ScheduleDetail;
  users: UserInfo[];
  rotationUsers: RotationUser[];
  nonMemberUsers: RotationUser[];
  coverageGaps: CoverageGap[];
  overrideConflicts: OverrideConflict[];
  epWiring: EpWiring | null;
  issues: string[];
  overallStatus: string;
  maxResults: number;
}

// ─── Fetch helpers ───────────────────────────────────────────────

async function findTeamWithPagination(ctx: ToolContext<PagerDutyClient>, teamId: string): Promise<TeamInfo | null> {
  let offset = 0;
  while (true) {
    const resp = await ctx.provider.get<TeamsResponse>("/teams", {
      limit: "100",
      offset: String(offset),
    });
    const found = resp.teams.find((t) => t.id === teamId);
    if (found) return found;
    if (!resp.more) return null;
    offset += 100;
  }
}

async function fetchUsers(ctx: ToolContext<PagerDutyClient>, teamId: string): Promise<UsersResponse> {
  return ctx.provider.get<UsersResponse>("/users", {
    "team_ids[]": teamId,
    limit: "100",
  });
}

async function findSchedulesForTeam(ctx: ToolContext<PagerDutyClient>, teamId: string): Promise<ScheduleSummary[]> {
  const result: ScheduleSummary[] = [];
  let offset = 0;
  while (true) {
    const resp = await ctx.provider.get<SchedulesResponse>("/schedules", {
      limit: "100",
      offset: String(offset),
    });
    result.push(...resp.schedules.filter((s) => s.team.id === teamId));
    if (!resp.more) return result;
    offset += 100;
  }
}

async function fetchScheduleDetail(
  ctx: ToolContext<PagerDutyClient>,
  scheduleId: string,
  since: string,
  until: string,
): Promise<ScheduleDetailResponse> {
  return ctx.provider.get<ScheduleDetailResponse>(`/schedules/${scheduleId}`, {
    "include[]": "schedule_layers",
    since,
    until,
  });
}

async function fetchOverrides(
  ctx: ToolContext<PagerDutyClient>,
  scheduleId: string,
  since: string,
  until: string,
): Promise<OverridesResponse> {
  return ctx.provider.get<OverridesResponse>(`/schedules/${scheduleId}/overrides`, {
    since,
    until,
  });
}

async function fetchEscalationPolicy(
  ctx: ToolContext<PagerDutyClient>,
  epId: string,
): Promise<EscalationPolicyResponse | null> {
  return ctx.provider.get<EscalationPolicyResponse>(`/escalation_policies/${epId}`);
}

// ─── Compute / Derive helpers ────────────────────────────────────

function extractRotationUsers(layers: ScheduleLayer[]): RotationUser[] {
  const seen = new Set<string>();
  const users: RotationUser[] = [];
  for (const layer of layers) {
    for (const entry of layer.users) {
      if (!seen.has(entry.user.id)) {
        seen.add(entry.user.id);
        users.push(entry.user);
      }
    }
  }
  return users;
}

function computeCoverageGaps(entries: RenderedEntry[]): CoverageGap[] {
  if (entries.length <= 1) return [];
  const sorted = [...entries].sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const gaps: CoverageGap[] = [];
  for (let i = 0; i < sorted.length - 1; i++) {
    const current = sorted[i]!;
    const next = sorted[i + 1]!;
    const gapMs = Date.parse(next.start) - Date.parse(current.end);
    if (gapMs > 0) {
      gaps.push({ gap_start: current.end, gap_end: next.start, gap_hours: gapMs / 3_600_000 });
    }
  }
  return gaps;
}

function computeOverrideConflicts(overrides: OverrideEntry[]): OverrideConflict[] {
  if (overrides.length <= 1) return [];
  const conflicts: OverrideConflict[] = [];
  for (let i = 0; i < overrides.length; i++) {
    for (let j = i + 1; j < overrides.length; j++) {
      const a = overrides[i]!;
      const b = overrides[j]!;
      if (Date.parse(a.start) < Date.parse(b.end) && Date.parse(a.end) > Date.parse(b.start)) {
        const overlapStart = Date.parse(a.start) > Date.parse(b.start) ? a.start : b.start;
        const overlapEnd = Date.parse(a.end) < Date.parse(b.end) ? a.end : b.end;
        conflicts.push({
          override_a: { id: a.id, start: a.start, end: a.end, user_name: a.user.name },
          override_b: { id: b.id, start: b.start, end: b.end, user_name: b.user.name },
          overlap_start: overlapStart,
          overlap_end: overlapEnd,
        });
      }
    }
  }
  return conflicts;
}

function computeEpWiring(
  epResponse: EscalationPolicyResponse | null,
  scheduleId: string,
  scheduleName: string,
  teamId: string,
): EpWiring | null {
  if (!epResponse) return null;
  const ep = epResponse.escalation_policy;
  const referenced_in_ep = ep.escalation_rules.some((rule) =>
    rule.targets.some((t) => t.type === "schedule_reference" && t.id === scheduleId),
  );
  const team_linked = ep.teams.some((t) => t.id === teamId);
  return { ep_id: ep.id, ep_name: ep.name, schedule_id: scheduleId, schedule_name: scheduleName, referenced_in_ep, team_linked };
}

function deriveStatus(
  nonMemberUsers: RotationUser[],
  coverageGaps: CoverageGap[],
  overrideConflicts: OverrideConflict[],
  epWiring: EpWiring | null,
): string {
  if (nonMemberUsers.length > 0) return "FAIL";
  const hasWarnings =
    coverageGaps.length > 0 ||
    overrideConflicts.length > 0 ||
    (epWiring !== null && (!epWiring.referenced_in_ep || !epWiring.team_linked));
  return hasWarnings ? "WARN" : "PASS";
}

function buildIssues(
  nonMemberUsers: RotationUser[],
  coverageGaps: CoverageGap[],
  overrideConflicts: OverrideConflict[],
  epWiring: EpWiring | null,
): string[] {
  const issues: string[] = [];
  if (nonMemberUsers.length > 0) issues.push(`Non-member users in layers: ${nonMemberUsers.length}`);
  if (coverageGaps.length > 0) issues.push(`Coverage gaps detected: ${coverageGaps.length}`);
  if (overrideConflicts.length > 0) issues.push(`Override conflicts detected: ${overrideConflicts.length}`);
  if (epWiring && !epWiring.referenced_in_ep) issues.push("Schedule not referenced in escalation policy");
  if (epWiring && !epWiring.team_linked) issues.push("Team not linked in escalation policy");
  return issues;
}

function buildOutputContent(p: OutputParams): string {
  const sections: string[] = [];

  // Section 1: Validation Summary (KV_PAIRS)
  sections.push("## Validation Summary");
  sections.push(`Status: ${p.overallStatus}`);
  sections.push(`Team: ${p.validatedTeam.name} (${p.validatedTeam.id})`);
  sections.push(`Schedule: ${p.schedule.name} (${p.schedule.id})`);
  sections.push(`Total Team Members: ${p.users.length}`);
  sections.push(`Schedule Layers: ${p.schedule.schedule_layers.length}`);
  sections.push(`Issues: ${p.issues.length === 0 ? "None" : p.issues.join("; ")}`);

  // Section 2: Team Members vs Rotation Users (TABLE)
  sections.push("\n## Team Members vs Rotation Users");
  const rotationIdSet = new Set(p.rotationUsers.map((u) => u.id));
  const memberRows: Record<string, string>[] = p.users.slice(0, p.maxResults).map((u) => ({
    "User ID": u.id,
    "Name": u.name,
    "Email": u.email,
    "In Schedule Layers": rotationIdSet.has(u.id) ? "Yes" : "No",
    "Is Team Member": "Yes",
  }));
  const nonMemberRows: Record<string, string>[] = p.nonMemberUsers.slice(0, p.maxResults).map((u) => ({
    "User ID": u.id,
    "Name": u.name,
    "Email": "—",
    "In Schedule Layers": "Yes",
    "Is Team Member": "No",
  }));
  sections.push(
    formatCSV(["User ID", "Name", "Email", "In Schedule Layers", "Is Team Member"], [
      ...memberRows,
      ...nonMemberRows,
    ]),
  );

  // Section 3: Schedule Layers (TABLE)
  sections.push("\n## Schedule Layers");
  const layerRows: Record<string, string>[] = p.schedule.schedule_layers
    .slice(0, p.maxResults)
    .map((layer) => ({
      "Layer Name": layer.name,
      "Start Date": layer.start,
      "Rotation Length (hours)": String(layer.rotation_turn_length_seconds / 3600),
      "Assigned Users": layer.users.map((u) => u.user.name).join(", "),
    }));
  sections.push(formatCSV(["Layer Name", "Start Date", "Rotation Length (hours)", "Assigned Users"], layerRows));

  // Section 4: Coverage Gaps (TABLE)
  sections.push("\n## Coverage Gaps");
  if (p.coverageGaps.length === 0) {
    sections.push("No coverage gaps detected.");
  } else {
    const gapRows: Record<string, string>[] = p.coverageGaps.slice(0, p.maxResults).map((gap) => ({
      "Gap Start": gap.gap_start,
      "Gap End": gap.gap_end,
      "Duration (hours)": gap.gap_hours.toFixed(2),
    }));
    sections.push(formatCSV(["Gap Start", "Gap End", "Duration (hours)"], gapRows));
  }

  // Section 5: Override Conflicts (TABLE)
  sections.push("\n## Override Conflicts");
  if (p.overrideConflicts.length === 0) {
    sections.push("No override conflicts detected.");
  } else {
    const conflictRows: Record<string, string>[] = p.overrideConflicts.slice(0, p.maxResults).map((c) => ({
      "Override A User": c.override_a.user_name,
      "Override A Window": `${c.override_a.start} → ${c.override_a.end}`,
      "Override B User": c.override_b.user_name,
      "Override B Window": `${c.override_b.start} → ${c.override_b.end}`,
      "Overlap Start": c.overlap_start,
      "Overlap End": c.overlap_end,
    }));
    sections.push(
      formatCSV(
        ["Override A User", "Override A Window", "Override B User", "Override B Window", "Overlap Start", "Overlap End"],
        conflictRows,
      ),
    );
  }

  // Section 6: Escalation Policy Wiring (KV_PAIRS)
  sections.push("\n## Escalation Policy Wiring");
  if (p.epWiring === null) {
    sections.push("EP wiring data not available (escalation_policy_id not provided or EP not found).");
  } else {
    sections.push(`EP ID: ${p.epWiring.ep_id}`);
    sections.push(`EP Name: ${p.epWiring.ep_name}`);
    sections.push(`Schedule Referenced in EP: ${p.epWiring.referenced_in_ep ? "Yes" : "No"}`);
    sections.push(`Team Linked to EP: ${p.epWiring.team_linked ? "Yes" : "No"}`);
  }

  return `${p.contextLine}\n\n${sections.join("\n")}`;
}

// ─── Handler ─────────────────────────────────────────────────────

export const rotationSetupValidatorHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<PagerDutyClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as RotationSetupValidatorParams;
  validateRequiredString(params.team_id, "team_id");

  const since = params.override_since ?? new Date().toISOString();
  const until = params.override_until ?? new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();

  // Phase 1: teams — CRITICAL, sequential
  const validatedTeam = await findTeamWithPagination(ctx, params.team_id);
  if (!validatedTeam) throw noDataError("Team", params.team_id);

  // Phase 2: users + schedules — parallel
  const [usersResult, schedulesResult] = await Promise.allSettled([
    fetchUsers(ctx, params.team_id),
    findSchedulesForTeam(ctx, params.team_id),
  ]);
  const degraded: string[] = [];
  const users = usersResult.status === "fulfilled" ? usersResult.value.users : [];
  if (usersResult.status === "rejected") degraded.push("Users");
  const teamSchedules = schedulesResult.status === "fulfilled" ? schedulesResult.value : [];
  if (schedulesResult.status === "rejected") degraded.push("Schedules");

  if (teamSchedules.length === 0) throw noDataError("Schedule", `team ${params.team_id}`);

  const scheduleId = params.schedule_id ?? teamSchedules[0]!.id;

  // Phase 3: schedule detail — sequential (needs scheduleId)
  const scheduleDetailResp = await fetchScheduleDetail(ctx, scheduleId, since, until);
  const schedule = scheduleDetailResp.schedule;

  // Phase 4: overrides + EP — parallel (ENRICHMENT)
  const epId = params.escalation_policy_id;
  const [overridesResult, epResult] = await Promise.allSettled([
    fetchOverrides(ctx, scheduleId, since, until),
    epId ? fetchEscalationPolicy(ctx, epId) : Promise.resolve(null),
  ]);
  const overrides = overridesResult.status === "fulfilled" ? overridesResult.value.overrides : [];
  if (overridesResult.status === "rejected") degraded.push("Overrides");
  const epResponse = epResult.status === "fulfilled" ? epResult.value : null;
  if (epResult.status === "rejected") degraded.push("EscalationPolicy");

  // Transform
  const teamMemberIdSet = new Set(users.map((u) => u.id));
  const rotationUsers = extractRotationUsers(schedule.schedule_layers);
  const nonMemberUsers = rotationUsers.filter((u) => !teamMemberIdSet.has(u.id));
  const coverageGaps = computeCoverageGaps(schedule.final_schedule?.rendered_schedule_entries ?? []);
  const overrideConflicts = computeOverrideConflicts(overrides);
  const epWiring = computeEpWiring(epResponse, schedule.id, schedule.name, params.team_id);

  const issues = buildIssues(nonMemberUsers, coverageGaps, overrideConflicts, epWiring);
  const overallStatus = deriveStatus(nonMemberUsers, coverageGaps, overrideConflicts, epWiring);

  // Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const contextLine = `Rotation validation for team ${params.team_id}: ${overallStatus} — ${issues.length} issue(s) found across ${teamSchedules.length} schedule(s)`;
  const content = buildOutputContent({
    contextLine,
    validatedTeam,
    schedule,
    users,
    rotationUsers,
    nonMemberUsers,
    coverageGaps,
    overrideConflicts,
    epWiring,
    issues,
    overallStatus,
    maxResults,
  });

  const total = rotationUsers.length;
  const shown = Math.min(total, maxResults);
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shown, 0);

  // Hints
  const hints: string[] = [
    "All users assigned in schedule layers should be active members of the team to receive on-call notifications correctly",
    "Escalation policy targets of type schedule_reference must include the schedule ID for correct incident routing",
    "Override conflicts occur when two overrides have overlapping time ranges; the most recently created override takes precedence in PagerDuty",
    "Coverage gaps indicate time periods with no on-call user assigned; incidents created during gaps may not be routed to any responder",
  ];
  if (nonMemberUsers.length > 0) {
    hints.push(`${nonMemberUsers.length} user(s) in schedule layers are not team members: ${nonMemberUsers.map((u) => u.name).join(", ")}`);
  }
  if (coverageGaps.length > 0) {
    const longestGap = [...coverageGaps].sort((a, b) => b.gap_hours - a.gap_hours)[0]!;
    hints.push(`${coverageGaps.length} coverage gap(s) detected in schedule. Longest gap: ${longestGap.gap_hours.toFixed(1)} hours starting at ${longestGap.gap_start}`);
  }
  if (overrideConflicts.length > 0) {
    hints.push(`${overrideConflicts.length} override conflict(s) found in the coverage window — review and remove duplicate overrides to avoid ambiguous on-call assignments`);
  }
  if (epWiring !== null && !epWiring.referenced_in_ep) {
    hints.push(`Schedule '${epWiring.schedule_name}' is NOT referenced by escalation policy '${epWiring.ep_name}'. Incidents assigned to this policy will not page on-call users from this schedule.`);
  }
  if (epWiring !== null && !epWiring.team_linked) {
    hints.push(`Team is NOT linked to escalation policy '${epWiring.ep_name}'. Add the team association to ensure correct ownership and routing.`);
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};

void RotationSetupValidatorInput;
