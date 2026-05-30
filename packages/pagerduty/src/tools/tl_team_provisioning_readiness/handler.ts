import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { TeamProvisioningReadinessInput } from "./schema.js";
import type { TeamProvisioningReadinessParams } from "./types.js";
import type {
  TeamItem,
  UserItem,
  LicenseAllocationItem,
  TagItem,
  UserLicenseStatus,
  ReadinessSummary,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/pagerduty-output.js";
import { noDataError, validateRequiredString } from "../../adapter/pagerduty-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchTeams(ctx: ToolContext<PagerDutyClient>, teamName: string): Promise<TeamItem[]> {
  const resp = await ctx.provider.get<{ teams: TeamItem[] }>("/teams", {
    query: teamName,
    limit: "100",
  });
  return resp.teams ?? [];
}

async function fetchUsers(ctx: ToolContext<PagerDutyClient>): Promise<UserItem[]> {
  const resp = await ctx.provider.get<{ users: UserItem[] }>("/users", {
    limit: "100",
  });
  return resp.users ?? [];
}

async function fetchLicenseAllocations(ctx: ToolContext<PagerDutyClient>): Promise<LicenseAllocationItem[]> {
  const resp = await ctx.provider.get<{ license_allocations: LicenseAllocationItem[] }>(
    "/license_allocations",
    { limit: "100" },
  );
  return resp.license_allocations ?? [];
}

async function fetchTags(ctx: ToolContext<PagerDutyClient>): Promise<TagItem[]> {
  const resp = await ctx.provider.get<{ tags: TagItem[] }>("/tags", { limit: "100" });
  return resp.tags ?? [];
}

// ─── Compute / Derive helpers ────────────────────────────────────

function computeUserRoster(
  foundUsers: UserItem[],
  missingUserIds: string[],
  allocations: LicenseAllocationItem[],
): UserLicenseStatus[] {
  const found: UserLicenseStatus[] = foundUsers.map((u) => {
    const alloc = allocations.find((a) => a.user.id === u.id);
    return {
      user_id: u.id,
      user_name: u.name,
      user_email: u.email,
      found: true,
      has_license: alloc !== undefined,
      license_name: alloc?.license.name ?? null,
    };
  });
  const missing: UserLicenseStatus[] = missingUserIds.map((id) => ({
    user_id: id,
    user_name: "N/A",
    user_email: "N/A",
    found: false,
    has_license: false,
    license_name: null,
  }));
  return [...found, ...missing];
}

function computeTagValidity(
  allTags: TagItem[],
  tagIds: string[],
): { foundTags: TagItem[]; invalidTagIds: string[] } {
  if (tagIds.length === 0) return { foundTags: [], invalidTagIds: [] };
  const foundTags = allTags.filter((t) => tagIds.includes(t.id));
  const invalidTagIds = tagIds.filter((id) => !foundTags.some((t) => t.id === id));
  return { foundTags, invalidTagIds };
}

function computeReadiness(
  conflictTeams: TeamItem[],
  userRoster: UserLicenseStatus[],
  invalidTagIds: string[],
): ReadinessSummary {
  const missingUsersCount = userRoster.filter((u) => !u.found).length;
  const unlicensedUsersCount = userRoster.filter((u) => u.found && !u.has_license).length;
  const nameConflict = conflictTeams.length > 0;
  const readyToProvision =
    !nameConflict &&
    missingUsersCount === 0 &&
    unlicensedUsersCount === 0 &&
    invalidTagIds.length === 0;
  return {
    ready_to_provision: readyToProvision,
    name_conflict: nameConflict,
    missing_users_count: missingUsersCount,
    unlicensed_users_count: unlicensedUsersCount,
    invalid_tags_count: invalidTagIds.length,
  };
}

function formatReadinessSummary(summary: ReadinessSummary): string {
  return [
    `Ready to Provision: ${summary.ready_to_provision ? "Yes" : "No"}`,
    `Name Conflict: ${summary.name_conflict ? "Yes" : "No"}`,
    `Missing Users: ${summary.missing_users_count}`,
    `Unlicensed Users: ${summary.unlicensed_users_count}`,
    `Invalid Tags: ${summary.invalid_tags_count}`,
  ].join("\n");
}

function buildTagRows(
  tagIds: string[],
  foundTags: TagItem[],
  invalidTagIds: string[],
): Record<string, string>[] {
  return tagIds.map((id) => {
    const found = foundTags.find((t) => t.id === id);
    return {
      "Tag ID": id,
      "Label": found?.label ?? "N/A",
      "Valid": invalidTagIds.includes(id) ? "No" : "Yes",
    };
  });
}

function buildHints(
  conflictTeams: TeamItem[],
  missingUserIds: string[],
  unlicensedCount: number,
  invalidTagIds: string[],
  summary: ReadinessSummary,
  teamName: string,
  degraded: string[],
): string[] {
  const hints: string[] = [
    "All proposed team members must have an active license allocation before team creation.",
    "Team name conflict check is case-insensitive: 'platform-team' and 'Platform-Team' are treated as conflicts.",
    "Tags must exist in PagerDuty before they can be assigned to a new team — create them first if missing.",
  ];
  if (conflictTeams.length > 0) {
    hints.push(
      `${conflictTeams.length} team(s) found with conflicting name — choose a different team name before provisioning`,
    );
  }
  if (missingUserIds.length > 0) {
    hints.push(
      `${missingUserIds.length} user(s) not found in PagerDuty — create user accounts before provisioning the team`,
    );
  }
  if (unlicensedCount > 0) {
    hints.push(
      `${unlicensedCount} user(s) have no active license allocation — assign licenses before provisioning`,
    );
  }
  if (invalidTagIds.length > 0) {
    hints.push(`${invalidTagIds.length} tag(s) not found — create the missing tags before provisioning`);
  }
  if (summary.ready_to_provision) {
    hints.push(`All prerequisites met — team '${teamName}' is ready to be provisioned`);
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const teamProvisioningReadinessHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<PagerDutyClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as TeamProvisioningReadinessParams;
  validateRequiredString(params.team_name, "team_name");

  if (params.user_ids.length === 0) throw noDataError("User", `team ${params.team_name} provisioning`);

  // Step 1: Fetch all in parallel (Tier B — Promise.allSettled)
  const [r1, r2, r3, r4] = await Promise.allSettled([
    fetchTeams(ctx, params.team_name),
    fetchUsers(ctx),
    fetchLicenseAllocations(ctx),
    fetchTags(ctx),
  ]);

  // c1, c2, c3 are CRITICAL — propagate failure
  if (r1.status === "rejected") throw r1.reason;
  if (r2.status === "rejected") throw r2.reason;
  if (r3.status === "rejected") throw r3.reason;

  const teams = r1.value;
  const users = r2.value;
  const allocations = r3.value;

  // c4 is ENRICHMENT — degrade gracefully
  const degraded: string[] = [];
  let foundTags: TagItem[] = [];
  let invalidTagIds: string[] = [];
  const tagIds = params.tag_ids ?? [];

  if (r4.status === "fulfilled") {
    const tagValidity = computeTagValidity(r4.value, tagIds);
    foundTags = tagValidity.foundTags;
    invalidTagIds = tagValidity.invalidTagIds;
  } else {
    degraded.push("Tag");
  }

  // Step 2: Transform (t1 → t5)
  const conflictTeams = teams.filter(
    (t) => t.name.toLowerCase() === params.team_name.toLowerCase(),
  );
  const foundUsers = users.filter((u) => params.user_ids.includes(u.id));
  const missingUserIds = params.user_ids.filter((id) => !foundUsers.some((u) => u.id === id));
  const userRoster = computeUserRoster(foundUsers, missingUserIds, allocations);
  const summary = computeReadiness(conflictTeams, userRoster, invalidTagIds);

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const shownRoster = userRoster.slice(0, maxResults);

  const contextLine = `Provisioning readiness for team '${params.team_name}' with ${params.user_ids.length} proposed member(s) and ${tagIds.length} tag(s)`;

  const conflictRows: Record<string, string>[] = conflictTeams.map((t) => ({
    "Conflicting Team ID": t.id,
    "Name": t.name,
    "Description": t.description,
  }));

  const rosterRows: Record<string, string>[] = shownRoster.map((u) => ({
    "User ID": u.user_id,
    "Name": u.user_name,
    "Email": u.user_email,
    "Found": u.found ? "Yes" : "No",
    "Has License": u.has_license ? "Yes" : "No",
    "License Name": u.license_name ?? "",
  }));

  const tagRows = buildTagRows(tagIds, foundTags, invalidTagIds);

  const tagSectionBody = degraded.includes("Tag")
    ? "Tag data unavailable"
    : formatCSV(["Tag ID", "Label", "Valid"], tagRows);

  const content = [
    contextLine,
    `\n## Provisioning Readiness Summary\n${formatReadinessSummary(summary)}`,
    `\n## Team Name Conflict Check\n${formatCSV(["Conflicting Team ID", "Name", "Description"], conflictRows)}`,
    `\n## User Roster Readiness\n${formatCSV(["User ID", "Name", "Email", "Found", "Has License", "License Name"], rosterRows)}`,
    `\n## Tag Validity\n${tagSectionBody}`,
  ].join("\n");

  const total = userRoster.length;
  const shown = shownRoster.length;
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shown, 0);

  // Step 4: Hints
  const unlicensedCount = userRoster.filter((u) => u.found && !u.has_license).length;
  const hints = buildHints(
    conflictTeams, missingUserIds, unlicensedCount, invalidTagIds, summary, params.team_name, degraded,
  );

  return { content: trimmed, hints, pagination };
};

void TeamProvisioningReadinessInput;
