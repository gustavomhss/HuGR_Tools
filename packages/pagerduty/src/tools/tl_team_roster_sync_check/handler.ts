import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { TeamRosterSyncCheckInput } from "./schema.js";
import type {
  TeamRosterSyncCheckParams,
  TeamMembersApiResponse,
  SchedulesApiResponse,
  ScheduleDetailApiResponse,
  TeamMemberInfo,
  ScheduleLayerUser,
  GhostEntry,
  UnscheduledMember,
  ScheduleListItem,
  SortedMember,
  SyncSummary,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/pagerduty-output.js";
import { noDataError, validateRequiredString } from "../../adapter/pagerduty-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchTeamMembers(
  ctx: ToolContext<PagerDutyClient>,
  params: TeamRosterSyncCheckParams,
): Promise<TeamMembersApiResponse> {
  return ctx.provider.get<TeamMembersApiResponse>(
    `/teams/${params.team_id}/members`,
    {},
  );
}

async function fetchTeamSchedules(
  ctx: ToolContext<PagerDutyClient>,
  params: TeamRosterSyncCheckParams,
): Promise<SchedulesApiResponse> {
  return ctx.provider.get<SchedulesApiResponse>(
    `/schedules`,
    { "team_ids[]": params.team_id },
  );
}

async function fetchScheduleDetail(
  ctx: ToolContext<PagerDutyClient>,
  scheduleId: string,
): Promise<ScheduleDetailApiResponse> {
  return ctx.provider.get<ScheduleDetailApiResponse>(
    `/schedules/${scheduleId}`,
    { "include[]": "schedule_layers" },
  );
}

// ─── Transform helpers ────────────────────────────────────────────

function buildTeamMemberMap(
  members: TeamMembersApiResponse["members"],
): Map<string, TeamMemberInfo> {
  const map = new Map<string, TeamMemberInfo>();
  for (const entry of members) {
    map.set(entry.user.id, {
      name: entry.user.name,
      email: entry.user.email,
      teamRole: entry.role,
    });
  }
  return map;
}

function extractScheduleLayerUsers(
  detail: ScheduleDetailApiResponse | null,
): ScheduleLayerUser[] {
  if (!detail) return [];
  const result: ScheduleLayerUser[] = [];
  for (const layer of detail.schedule.schedule_layers) {
    for (const lu of layer.users) {
      result.push({
        userId: lu.user.id,
        userName: lu.user.name,
        layerId: layer.id,
        layerName: layer.name,
        scheduleId: detail.schedule.id,
        scheduleName: detail.schedule.name,
      });
    }
  }
  return result;
}

function computeGhostEntries(
  layerUsers: ScheduleLayerUser[],
  memberMap: Map<string, TeamMemberInfo>,
): GhostEntry[] {
  const memberIds = new Set(memberMap.keys());
  const seen = new Set<string>();
  const ghosts: GhostEntry[] = [];
  for (const entry of layerUsers) {
    if (!memberIds.has(entry.userId) && !seen.has(entry.userId)) {
      seen.add(entry.userId);
      ghosts.push(entry);
    }
  }
  return ghosts;
}

function computeUnscheduledMembers(
  memberMap: Map<string, TeamMemberInfo>,
  layerUsers: ScheduleLayerUser[],
): UnscheduledMember[] {
  const scheduledIds = new Set(layerUsers.map(u => u.userId));
  return Array.from(memberMap.entries())
    .filter(([userId]) => !scheduledIds.has(userId))
    .map(([userId, info]) => ({ userId, ...info }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

function buildContent(
  summary: SyncSummary,
  shownMembers: SortedMember[],
  ghosts: GhostEntry[],
  unscheduled: UnscheduledMember[],
  schedules: ScheduleListItem[],
): string {
  const ctx = `Roster sync check for team ${summary.teamId} — ${summary.totalMembers} members across ${summary.totalSchedules} schedules — status: ${summary.syncStatus}`;

  const kvSection = [
    "## Sync Summary",
    `Team ID: ${summary.teamId}`,
    `Total Members: ${summary.totalMembers}`,
    `Total Schedules: ${summary.totalSchedules}`,
    `Ghost Entries: ${summary.ghostCount}`,
    `Unscheduled Members: ${summary.unscheduledCount}`,
    `Sync Status: ${summary.syncStatus}`,
  ].join("\n");

  const rosterRows: Record<string, string>[] = shownMembers.map(m => ({
    "Name": m.name, "Email": m.email, "Team Role": m.teamRole,
  }));
  const rosterSection = `## Official Team Roster\n${formatCSV(["Name", "Email", "Team Role"], rosterRows)}`;

  const ghostRows: Record<string, string>[] = ghosts.map(g => ({
    "User": g.userName, "Schedule": g.scheduleName, "Layer": g.layerName,
  }));
  const ghostSection = `## Ghost Schedule Entries\n${ghosts.length > 0 ? formatCSV(["User", "Schedule", "Layer"], ghostRows) : "(none)"}`;

  const unscheduledRows: Record<string, string>[] = unscheduled.map(m => ({
    "Name": m.name, "Email": m.email, "Team Role": m.teamRole,
  }));
  const unscheduledSection = `## Unscheduled Team Members\n${unscheduled.length > 0 ? formatCSV(["Name", "Email", "Team Role"], unscheduledRows) : "(none)"}`;

  const scheduleRows: Record<string, string>[] = schedules.map(s => ({
    "Schedule Name": s.scheduleName, "Schedule ID": s.scheduleId, "Time Zone": s.timeZone,
  }));
  const schedulesSection = `## Associated Schedules\n${schedules.length > 0 ? formatCSV(["Schedule Name", "Schedule ID", "Time Zone"], scheduleRows) : "(none)"}`;

  return [ctx, kvSection, rosterSection, ghostSection, unscheduledSection, schedulesSection].join("\n\n");
}

// ─── Handler ──────────────────────────────────────────────────────

export const teamRosterSyncCheckHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<PagerDutyClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as TeamRosterSyncCheckParams;
  validateRequiredString(params.team_id, "team_id");

  // Step 1a: Parallel fetch c1 (team members) + c2 (schedules)
  const [membersResult, schedulesResult] = await Promise.allSettled([
    fetchTeamMembers(ctx, params),
    fetchTeamSchedules(ctx, params),
  ]);

  if (membersResult.status === "rejected") throw membersResult.reason as Error;
  const rawMembers = membersResult.value.members ?? [];
  if (rawMembers.length === 0) throw noDataError("Team", `team ${params.team_id}`);

  if (schedulesResult.status === "rejected") throw schedulesResult.reason as Error;
  const rawSchedules = schedulesResult.value.schedules ?? [];

  // Step 1b: c3 (schedule detail) — ENRICHMENT, skip if no schedule available
  const scheduleId = params.schedule_id ?? rawSchedules[0]?.id;
  let scheduleDetail: ScheduleDetailApiResponse | null = null;
  if (scheduleId) {
    try {
      scheduleDetail = await fetchScheduleDetail(ctx, scheduleId);
    } catch {
      scheduleDetail = null;
    }
  }

  // t1: teamMemberMap
  const teamMemberMap = buildTeamMemberMap(rawMembers);

  // t2: flattened schedule layer users
  const scheduleLayerUsers = extractScheduleLayerUsers(scheduleDetail);

  // t3: ghost entries (in layers but not on team)
  const ghostEntries = computeGhostEntries(scheduleLayerUsers, teamMemberMap);

  // t4: unscheduled members (on team but not in any layer)
  const unscheduledMembers = computeUnscheduledMembers(teamMemberMap, scheduleLayerUsers);

  // t5: schedule list sorted by name
  const scheduleList: ScheduleListItem[] = rawSchedules
    .map(s => ({ scheduleId: s.id, scheduleName: s.name, timeZone: s.time_zone }))
    .sort((a, b) => a.scheduleName.localeCompare(b.scheduleName, undefined, { sensitivity: "base" }));

  // t6: summary
  const syncStatus: "IN_SYNC" | "DRIFT_DETECTED" =
    ghostEntries.length === 0 && unscheduledMembers.length === 0 ? "IN_SYNC" : "DRIFT_DETECTED";
  const summary: SyncSummary = {
    teamId: params.team_id,
    totalMembers: teamMemberMap.size,
    totalSchedules: scheduleList.length,
    ghostCount: ghostEntries.length,
    unscheduledCount: unscheduledMembers.length,
    syncStatus,
  };

  // t7: sorted members
  const sortedMembers: SortedMember[] = Array.from(teamMemberMap.entries())
    .map(([userId, info]) => ({ userId, ...info }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));

  // Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = sortedMembers.length;
  const shownMembers = sortedMembers.slice(0, maxResults);

  const content = buildContent(summary, shownMembers, ghostEntries, unscheduledMembers, scheduleList);
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shownMembers.length, 0);

  // Hints
  const hints: string[] = [
    "Ghost entries are users listed in schedule rotation layers but absent from the official team roster — common after org reorg removes users from a team without updating schedule layer assignments.",
    "Unscheduled members are official team members with no assignment in any schedule layer — they will not receive on-call alerts for this team.",
    "Run this tool before and after roster changes to establish a pre-sync baseline and confirm post-sync alignment.",
  ];
  if (summary.ghostCount > 0) {
    hints.push(`${summary.ghostCount} ghost entries detected in schedule layers — remove or reassign these departed users to prevent stale on-call routing.`);
  }
  if (summary.unscheduledCount > 0) {
    hints.push(`${summary.unscheduledCount} team members are not assigned to any schedule layer — add them to a rotation or confirm their exclusion is intentional.`);
  }
  if (summary.syncStatus === "IN_SYNC") {
    hints.push("Team roster and schedule layer assignments are fully aligned — no corrective action required.");
  }
  if (summary.totalSchedules === 0) {
    hints.push("No schedules found for this team — verify the team has on-call schedules configured or confirm the team_id is correct.");
  }

  return { content: trimmed, hints, pagination };
};

void TeamRosterSyncCheckInput;
