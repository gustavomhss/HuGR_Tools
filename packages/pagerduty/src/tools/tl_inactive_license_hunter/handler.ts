import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { InactiveLicenseHunterInput } from "./schema.js";
import type {
  InactiveLicenseHunterParams,
  LicenseAllocation,
  LicenseAllocationsResponse,
  UserRecord,
  UsersResponse,
  UserSession,
  UserSessionsResponse,
  OncallEntry,
  OncallsResponse,
  LicenseHolder,
  EnrichedHolder,
  HolderWithActivity,
  InactiveCandidate,
  CandidateWithSchedule,
  DeallocationReport,
} from "./types.js";
import {
  formatCSV,
  enforceTokenBudget,
  getTokenBudget,
  getMaxResults,
} from "../../adapter/pagerduty-output.js";
import { noDataError } from "../../adapter/pagerduty-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchLicenseAllocations(
  ctx: ToolContext<PagerDutyClient>,
): Promise<LicenseAllocationsResponse> {
  return ctx.provider.get<LicenseAllocationsResponse>("/license_allocations", {});
}

async function fetchAllUsers(ctx: ToolContext<PagerDutyClient>): Promise<UserRecord[]> {
  const all: UserRecord[] = [];
  let offset = 0;
  let more = true;
  while (more) {
    const resp = await ctx.provider.get<UsersResponse>("/users", {
      limit: "100",
      "include[]": "contact_methods",
      offset: String(offset),
    });
    all.push(...(resp.users ?? []));
    more = resp.more ?? false;
    offset += resp.limit ?? 100;
  }
  return all;
}

async function fetchUserSessions(
  ctx: ToolContext<PagerDutyClient>,
  userId: string,
  since: string,
): Promise<UserSession[]> {
  try {
    const resp = await ctx.provider.get<UserSessionsResponse>(
      `/users/${userId}/sessions`,
      { since },
    );
    return resp.user_sessions ?? [];
  } catch {
    return [];
  }
}

async function fetchSessionsBatched(
  ctx: ToolContext<PagerDutyClient>,
  userIds: string[],
  since: string,
): Promise<Map<string, UserSession[]>> {
  const results = new Map<string, UserSession[]>();
  const BATCH_SIZE = 5;
  for (let i = 0; i < userIds.length; i += BATCH_SIZE) {
    const batch = userIds.slice(i, i + BATCH_SIZE);
    const settled = await Promise.allSettled(
      batch.map((id) => fetchUserSessions(ctx, id, since)),
    );
    batch.forEach((id, idx) => {
      const r = settled[idx];
      results.set(id, r?.status === "fulfilled" ? r.value : []);
    });
  }
  return results;
}

async function fetchOncalls(
  ctx: ToolContext<PagerDutyClient>,
  until: string,
): Promise<OncallEntry[]> {
  try {
    const resp = await ctx.provider.get<OncallsResponse>("/oncalls", {
      since: new Date().toISOString(),
      until,
    });
    return resp.oncalls ?? [];
  } catch {
    return [];
  }
}

// ─── Transform helpers ───────────────────────────────────────────

function extractLicenseHolders(allocations: LicenseAllocation[]): LicenseHolder[] {
  return allocations.map((entry) => ({
    user_id: entry.user.id,
    user_name: entry.user.name,
    user_email: entry.user.email,
    license_name: entry.license.name,
    license_id: entry.license.id,
  }));
}

function joinWithUsers(
  holders: LicenseHolder[],
  users: UserRecord[],
): EnrichedHolder[] {
  const userMap = new Map(users.map((u) => [u.id, u]));
  return holders.map((h) => {
    const u = userMap.get(h.user_id);
    return {
      ...h,
      role: u?.role ?? null,
      created_at: u?.created_at ?? null,
      time_zone: u?.time_zone ?? null,
    };
  });
}

function enrichWithSessions(
  holders: EnrichedHolder[],
  sessions: Map<string, UserSession[]>,
): HolderWithActivity[] {
  return holders.map((h) => {
    const userSessions = sessions.get(h.user_id) ?? [];
    if (userSessions.length > 0) {
      const lastLoginAt = userSessions.reduce(
        (max, s) => (s.created_at > max ? s.created_at : max),
        userSessions[0]!.created_at,
      );
      return { ...h, last_login_at: lastLoginAt, has_recent_session: true };
    }
    return { ...h, last_login_at: null, has_recent_session: false };
  });
}

function computeInactiveCandidates(
  holders: HolderWithActivity[],
  thresholdDays: number,
): InactiveCandidate[] {
  const now = Date.now();
  return holders
    .map((h) => {
      const inactivity_days =
        h.has_recent_session && h.last_login_at
          ? Math.floor((now - new Date(h.last_login_at).getTime()) / 86400000)
          : thresholdDays;
      return { ...h, inactivity_days };
    })
    .filter((h) => h.inactivity_days >= thresholdDays)
    .sort((a, b) => b.inactivity_days - a.inactivity_days);
}

function enrichWithScheduleFlags(
  candidates: InactiveCandidate[],
  oncalls: OncallEntry[],
): CandidateWithSchedule[] {
  const oncallUserIds = new Set(oncalls.map((o) => o.user.id));
  const userSchedules = new Map<string, string[]>();
  for (const o of oncalls) {
    const existing = userSchedules.get(o.user.id) ?? [];
    if (!existing.includes(o.schedule.name)) existing.push(o.schedule.name);
    userSchedules.set(o.user.id, existing);
  }
  return candidates.map((c) => ({
    ...c,
    rotation_conflict: oncallUserIds.has(c.user_id),
    conflicting_schedules: userSchedules.get(c.user_id) ?? [],
  }));
}

function groupIntoReport(
  candidates: CandidateWithSchedule[],
  totalAllocated: number,
  inactiveCount: number,
): DeallocationReport {
  const safe_to_deallocate = candidates
    .filter((c) => !c.rotation_conflict)
    .sort((a, b) => b.inactivity_days - a.inactivity_days);
  const rotation_conflict_flagged = candidates
    .filter((c) => c.rotation_conflict)
    .sort((a, b) => b.inactivity_days - a.inactivity_days);
  return {
    summary: {
      total_allocated: totalAllocated,
      inactive_count: inactiveCount,
      safe_count: safe_to_deallocate.length,
      conflict_count: rotation_conflict_flagged.length,
    },
    safe_to_deallocate,
    rotation_conflict_flagged,
  };
}

// ─── Format helpers ──────────────────────────────────────────────

function formatReport(
  report: DeallocationReport,
  params: InactiveLicenseHunterParams,
  maxPerTable: number,
): string {
  const { summary, safe_to_deallocate, rotation_conflict_flagged } = report;
  const contextLine = `Found ${summary.inactive_count} inactive license holders out of ${summary.total_allocated} allocated (${summary.safe_count} safe to deallocate, ${summary.conflict_count} with schedule conflicts)`;
  const kvLines = [
    "## License Capacity Summary",
    `Total Allocated: ${summary.total_allocated}`,
    `Inactive Count: ${summary.inactive_count}`,
    `Safe to Deallocate: ${summary.safe_count}`,
    `Schedule Conflicts: ${summary.conflict_count}`,
    `Inactivity Threshold: ${params.inactivity_threshold_days} days`,
    `Schedule Lookahead: ${params.schedule_lookahead_days} days`,
  ].join("\n");

  const safeHeaders = ["Name", "Email", "License Type", "Days Inactive", "Last Login"];
  const safeShown = safe_to_deallocate.slice(0, maxPerTable);
  const safeRows: Record<string, string>[] = safeShown.map((c) => ({
    "Name": c.user_name,
    "Email": c.user_email,
    "License Type": c.license_name,
    "Days Inactive": String(c.inactivity_days),
    "Last Login": c.last_login_at ?? "N/A",
  }));
  const safeTable = `## Safe to Deallocate\n${safeShown.length > 0 ? formatCSV(safeHeaders, safeRows) : "(none)"}`;

  const conflictHeaders = ["Name", "Email", "License Type", "Days Inactive", "Conflicting Schedules"];
  const conflictShown = rotation_conflict_flagged.slice(0, maxPerTable);
  const conflictRows: Record<string, string>[] = conflictShown.map((c) => ({
    "Name": c.user_name,
    "Email": c.user_email,
    "License Type": c.license_name,
    "Days Inactive": String(c.inactivity_days),
    "Conflicting Schedules": c.conflicting_schedules.join(", "),
  }));
  const conflictTable = `## Inactive — Schedule Conflict Flagged\n${conflictShown.length > 0 ? formatCSV(conflictHeaders, conflictRows) : "(none)"}`;

  return [contextLine, "", kvLines, "", safeTable, "", conflictTable].join("\n");
}

function buildHints(
  report: DeallocationReport,
  params: InactiveLicenseHunterParams,
  degraded: string[],
): string[] {
  const { summary } = report;
  const hints: string[] = [
    "Inactive threshold defaults to 90 days. Override with the inactivity_threshold_days parameter.",
    "Schedule conflict check covers the next 30 days by default. Override with the schedule_lookahead_days parameter.",
    "Users in the 'Schedule Conflict Flagged' section must be removed from on-call schedules before license deallocation to prevent coverage gaps.",
    "License allocations may not reflect pending SCIM provisioning changes applied within the last 5 minutes.",
  ];
  if (summary.inactive_count === 0) {
    hints.push(
      `No inactive license holders found for the ${params.inactivity_threshold_days}-day threshold. All ${summary.total_allocated} license holders have recent login activity.`,
    );
  }
  if (summary.conflict_count > 0) {
    hints.push(
      `${summary.conflict_count} inactive user(s) are in upcoming on-call rotation. Remove them from schedules before deallocating licenses to prevent coverage gaps.`,
    );
  }
  if (summary.safe_count > 0) {
    hints.push(
      `${summary.safe_count} license(s) can be safely reclaimed immediately with no schedule impact.`,
    );
  }
  if (summary.total_allocated > 0 && summary.inactive_count / summary.total_allocated > 0.2) {
    hints.push("More than 20% of license holders are inactive. Consider scheduling a bulk offboarding review.");
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const inactiveLicenseHunterHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<PagerDutyClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as InactiveLicenseHunterParams;

  // Step 1: Fetch — sequential (c1 → c2), then parallel (c3 + c4)
  const licenseResp = await fetchLicenseAllocations(ctx);
  const allocations = licenseResp.license_allocations ?? [];
  if (allocations.length === 0) {
    throw noDataError("License", "license allocations");
  }

  const users = await fetchAllUsers(ctx);

  const since = new Date(
    Date.now() - params.inactivity_threshold_days * 86400000,
  ).toISOString();
  const until = new Date(
    Date.now() + params.schedule_lookahead_days * 86400000,
  ).toISOString();
  const userIds = allocations.map((a) => a.user.id);

  const [sessionsResult, oncallsResult] = await Promise.allSettled([
    fetchSessionsBatched(ctx, userIds, since),
    fetchOncalls(ctx, until),
  ]);

  const sessions =
    sessionsResult.status === "fulfilled"
      ? sessionsResult.value
      : new Map<string, UserSession[]>();
  const oncalls = oncallsResult.status === "fulfilled" ? oncallsResult.value : [];
  const degraded: string[] = [];
  if (sessionsResult.status === "rejected") degraded.push("User Sessions");
  if (oncallsResult.status === "rejected") degraded.push("On-call Schedules");

  // Step 2: Transform (t1 → t6)
  const licenseHolders = extractLicenseHolders(allocations);
  const enrichedHolders = joinWithUsers(licenseHolders, users);
  const holdersWithActivity = enrichWithSessions(enrichedHolders, sessions);
  const inactiveCandidates = computeInactiveCandidates(
    holdersWithActivity,
    params.inactivity_threshold_days,
  );
  const candidatesWithSchedule = enrichWithScheduleFlags(inactiveCandidates, oncalls);
  const report = groupIntoReport(
    candidatesWithSchedule,
    allocations.length,
    inactiveCandidates.length,
  );

  // Step 3: Format output
  const budget = getTokenBudget("detailed", ctx.env);
  const maxPerTable = getMaxResults("detailed");
  const content = formatReport(report, params, maxPerTable);
  const total = report.summary.inactive_count;
  const shown = report.summary.safe_count + report.summary.conflict_count;
  const { content: trimmed, pagination } = enforceTokenBudget(
    content,
    budget,
    total,
    shown,
    0,
  );

  // Step 4: Hints
  const hints = buildHints(report, params, degraded);

  return { content: trimmed, hints, pagination };
};

void InactiveLicenseHunterInput;
