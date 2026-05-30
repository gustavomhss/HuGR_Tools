import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { TeamMigrationVerifierInput } from "./schema.js";
import type { TeamMigrationVerifierParams } from "./types.js";
import type {
  TeamDetail,
  TeamRecord,
  TeamMemberRecord,
  TeamDetailPostMigration,
  SourceTeamBaseline,
  ConflictCheckEntry,
  MemberMappingValidation,
  UnmappedMemberEntry,
  NewTeamEntry,
  PostMigrationRosterResult,
  DecommissionStatus,
  SourceMemberEntry,
  MigrationRecord,
} from "./types.js";
import { formatCSV } from "../../adapter/sentry-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/sentry-output.js";
import { noDataError, validateRequiredString, validateRequiredStringArray } from "../../adapter/sentry-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchSourceTeam(
  ctx: ToolContext<SentryClient>,
  params: { organization_slug: string; source_team_slug: string },
): Promise<TeamDetail> {
  return ctx.provider.get<TeamDetail>(
    `/teams/${params.organization_slug}/${params.source_team_slug}/`,
    {},
  );
}

async function fetchOrgTeams(
  ctx: ToolContext<SentryClient>,
  params: { organization_slug: string },
): Promise<TeamRecord[]> {
  return ctx.provider.get<TeamRecord[]>(
    `/organizations/${params.organization_slug}/teams/`,
    {},
  );
}

async function fetchSourceTeamMembers(
  ctx: ToolContext<SentryClient>,
  params: { organization_slug: string; source_team_slug: string },
): Promise<TeamMemberRecord[]> {
  return ctx.provider.get<TeamMemberRecord[]>(
    `/teams/${params.organization_slug}/${params.source_team_slug}/members/`,
    {},
  );
}

// c4: OPTIONAL — returns [] on any error (RETURN_EMPTY fallback for 404/500)
async function fetchOrgTeamsPost(
  ctx: ToolContext<SentryClient>,
  params: { organization_slug: string },
): Promise<TeamRecord[]> {
  try {
    return await ctx.provider.get<TeamRecord[]>(
      `/organizations/${params.organization_slug}/teams/`,
      {},
    );
  } catch {
    return [];
  }
}

// c5: OPTIONAL — returns 404-fallback on 404, null on other errors (SKIP)
async function fetchSourceTeamPost(
  ctx: ToolContext<SentryClient>,
  params: { organization_slug: string; source_team_slug: string },
): Promise<TeamDetailPostMigration | null> {
  try {
    return await ctx.provider.get<TeamDetail>(
      `/teams/${params.organization_slug}/${params.source_team_slug}/`,
      {},
    ) as TeamDetailPostMigration;
  } catch (err: unknown) {
    const code =
      (err as { status?: number }).status ??
      (err as { statusCode?: number }).statusCode;
    if (code === 404) {
      return { id: "", slug: params.source_team_slug, name: "", memberCount: 0, _404Absent: true };
    }
    return null;
  }
}

// ─── Compute / Derive helpers ────────────────────────────────────

function extractSourceTeamBaseline(team: TeamDetail): SourceTeamBaseline {
  return {
    id: team.id,
    slug: team.slug,
    name: team.name,
    memberCount: team.memberCount,
    dateCreated: team.dateCreated ?? "",
  };
}

function computeConflictCheck(
  orgTeams: TeamRecord[],
  newTeamSlugs: string[],
): ConflictCheckEntry[] {
  return newTeamSlugs.map((s) => {
    const match = orgTeams.find((t) => t.slug.toLowerCase() === s.toLowerCase());
    return {
      planned_slug: s,
      conflict: !!match,
      conflicting_team_name: match ? match.name : null,
      conflicting_team_id: match ? match.id : null,
    };
  });
}

function computeMemberMappingValidation(
  sourceMembers: TeamMemberRecord[],
  migrationMapping: Array<{ email: string; target_team_slug: string }> | null,
): MemberMappingValidation {
  if (!migrationMapping || migrationMapping.length === 0) {
    return {
      total_source_count: sourceMembers.length,
      mapped_count: null,
      unmapped_members: [],
      all_mapped: null,
      mapping_provided: false,
    };
  }
  const unmapped: UnmappedMemberEntry[] = sourceMembers
    .filter((m) => !migrationMapping.some((mm) => mm.email.toLowerCase() === m.email.toLowerCase()))
    .map((m) => ({ email: m.email, id: m.id, role: m.role ?? null }));
  return {
    total_source_count: sourceMembers.length,
    mapped_count: sourceMembers.length - unmapped.length,
    unmapped_members: unmapped,
    all_mapped: unmapped.length === 0,
    mapping_provided: true,
  };
}

function computePostMigrationRoster(
  postOrgTeams: TeamRecord[] | null,
  newTeamSlugs: string[],
  baseline: SourceTeamBaseline,
): PostMigrationRosterResult | null {
  if (postOrgTeams === null) return null;
  const newTeams: NewTeamEntry[] = newTeamSlugs.map((s) => {
    const t = postOrgTeams.find((r) => r.slug.toLowerCase() === s.toLowerCase());
    return { slug: s, found: !!t, name: t ? t.name : null, memberCount: t ? t.memberCount : 0 };
  });
  const combined = newTeams.reduce((sum, t) => sum + t.memberCount, 0);
  return {
    new_teams: newTeams,
    combined_count: combined,
    source_baseline_count: baseline.memberCount,
    count_matches: combined === baseline.memberCount,
  };
}

function computeDecommissionStatus(
  c5: TeamDetailPostMigration | null,
): DecommissionStatus | null {
  if (c5 === null) return null;
  if (c5._404Absent) return { status: "DELETED", memberCount: 0, decommissioned: true };
  if (c5.memberCount === 0) return { status: "EMPTY", memberCount: 0, decommissioned: true };
  return { status: "STILL_HAS_MEMBERS", memberCount: c5.memberCount, decommissioned: false };
}

function buildMigrationRecord(
  baseline: SourceTeamBaseline,
  conflictCheck: ConflictCheckEntry[],
  memberMapping: MemberMappingValidation,
  postRoster: PostMigrationRosterResult | null,
  decommission: DecommissionStatus | null,
  sourceMembers: TeamMemberRecord[],
): MigrationRecord {
  const sourceMemberEntries: SourceMemberEntry[] = sourceMembers.map((m) => ({
    id: m.id,
    email: m.email,
    role: m.role ?? null,
    pending: m.pending ?? false,
  }));
  return {
    source_team: baseline,
    preflight: {
      conflict_check: conflictCheck,
      conflicts_found: conflictCheck.filter((c) => c.conflict).length,
      conflicts_clear: conflictCheck.every((c) => !c.conflict),
      member_mapping: memberMapping,
    },
    source_members: sourceMemberEntries,
    post_migration: postRoster !== null ? { ...postRoster, decommission } : null,
  };
}

// ─── Format helpers ──────────────────────────────────────────────

function formatContent(migRecord: MigrationRecord, maxResults: number): string {
  const sections: string[] = [];

  const st = migRecord.source_team;
  sections.push(
    ["## Pre-flight Baseline", `Team: ${st.name}`, `Slug: ${st.slug}`, `Member Count: ${st.memberCount}`, `Created: ${st.dateCreated}`].join("\n"),
  );

  const conflictRows: Record<string, string>[] = migRecord.preflight.conflict_check.map((c) => ({
    "Planned Slug": c.planned_slug,
    "Conflict": c.conflict ? "YES" : "NO",
    "Conflicting Team": c.conflicting_team_name ?? "—",
  }));
  sections.push(`## Name Conflict Check\n${formatCSV(["Planned Slug", "Conflict", "Conflicting Team"], conflictRows)}`);

  const shownMembers = migRecord.source_members.slice(0, maxResults);
  const memberRows: Record<string, string>[] = shownMembers.map((m) => ({
    "Email": m.email,
    "Member ID": m.id,
    "Role": m.role ?? "",
    "Pending": String(m.pending),
  }));
  sections.push(`## Source Team Members (${shownMembers.length}/${migRecord.source_members.length})\n${formatCSV(["Email", "Member ID", "Role", "Pending"], memberRows)}`);

  const mm = migRecord.preflight.member_mapping;
  sections.push(
    [
      "## Member Mapping Validation",
      `Mapping Provided: ${String(mm.mapping_provided)}`,
      `Total Source Count: ${mm.total_source_count}`,
      `Mapped Count: ${mm.mapped_count !== null ? String(mm.mapped_count) : "N/A"}`,
      `All Mapped: ${mm.all_mapped !== null ? String(mm.all_mapped) : "N/A"}`,
      `Unmapped Members: ${mm.unmapped_members.length > 0 ? mm.unmapped_members.map((u) => u.email).join(", ") : "none"}`,
    ].join("\n"),
  );

  if (migRecord.post_migration !== null) {
    const pm = migRecord.post_migration;
    const rosterRows: Record<string, string>[] = pm.new_teams.map((t) => ({
      "New Team Slug": t.slug,
      "Found": t.found ? "YES" : "NO",
      "Member Count": String(t.memberCount),
    }));
    sections.push(`## Post-migration Roster Verification\n${formatCSV(["New Team Slug", "Found", "Member Count"], rosterRows)}`);
    sections.push(
      ["## Count Equivalence Check", `Source Baseline Count: ${pm.source_baseline_count}`, `Combined New Teams Count: ${pm.combined_count}`, `Count Matches: ${String(pm.count_matches)}`].join("\n"),
    );
    const dc = pm.decommission;
    if (dc !== null) {
      sections.push(
        ["## Decommission Status", `Status: ${dc.status}`, `Member Count: ${dc.memberCount}`, `Decommissioned: ${String(dc.decommissioned)}`].join("\n"),
      );
    } else {
      sections.push("## Decommission Status\nData unavailable");
    }
  }

  return sections.join("\n\n");
}

function buildHints(migRecord: MigrationRecord, degraded: string[]): string[] {
  const hints: string[] = [
    "Team.memberCount is the integer member count stored on the team record; a value of 0 indicates no members are currently assigned to the team",
    "The Team LIST endpoint returns all teams in the org; name conflict detection is performed client-side by comparing new_team_slugs against existing team slugs (case-insensitive)",
    "No team membership audit log or change history endpoint exists in the Sentry API — this tool verifies current point-in-time state only, not a historical migration diff",
    "The Team Members LIST endpoint (/api/0/teams/{org}/{team}/members/) returns members scoped to that specific team; it does not include a teamRoles array in the response",
  ];
  if (migRecord.preflight.conflicts_found > 0) {
    hints.push(`${migRecord.preflight.conflicts_found} slug conflict(s) detected — resolve naming before executing migration writes to avoid overwriting existing teams`);
  }
  const mm = migRecord.preflight.member_mapping;
  if (mm.mapping_provided && mm.all_mapped === false) {
    hints.push(`${mm.unmapped_members.length} source team member(s) are not in the migration mapping — they will be dropped if migration proceeds without updating the plan`);
  }
  if (migRecord.post_migration !== null && !migRecord.post_migration.count_matches) {
    const pm = migRecord.post_migration;
    hints.push(`Post-migration count mismatch: source had ${pm.source_baseline_count} members, new teams combined have ${pm.combined_count} — investigate potential dropped memberships before decommissioning source team`);
  }
  if (migRecord.post_migration?.decommission !== null && migRecord.post_migration?.decommission?.decommissioned === false) {
    const dc = migRecord.post_migration!.decommission!;
    hints.push(`Source team still has ${dc.memberCount} member(s) — decommission is incomplete; remove remaining members before deleting the source team`);
  }
  if (migRecord.preflight.conflicts_clear && mm.mapping_provided && mm.all_mapped === true) {
    hints.push(`Pre-flight clear: zero slug conflicts and all ${mm.total_source_count} members are mapped — safe to proceed with migration write operations`);
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const teamMigrationVerifierHandler = async (
  rawParams: TeamMigrationVerifierParams,
  ctx: ToolContext<SentryClient>,
): Promise<ToolResult & { pagination?: unknown }> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "organization_slug");
  validateRequiredString(p, "source_team_slug");
  validateRequiredStringArray(p, "new_team_slugs");
  const params = rawParams as unknown as TeamMigrationVerifierParams;

  // Step 1: c1 — CRITICAL, sequential
  const sourceTeam = await fetchSourceTeam(ctx, params);

  // Step 2: c2, c3 — CRITICAL, parallel
  const [r2, r3] = await Promise.allSettled([
    fetchOrgTeams(ctx, params),
    fetchSourceTeamMembers(ctx, params),
  ]);
  if (r2.status === "rejected") throw r2.reason as Error;
  if (r3.status === "rejected") throw r3.reason as Error;
  const orgTeams = r2.value;
  const sourceMembers = r3.value;

  if (sourceMembers.length === 0 && sourceTeam.memberCount === 0) {
    throw noDataError("Team", `source team ${params.source_team_slug} has no members`);
  }

  // Step 3: c4, c5 — OPTIONAL, verify mode only
  const degraded: string[] = [];
  let postOrgTeams: TeamRecord[] | null = null;
  let postSourceTeam: TeamDetailPostMigration | null = null;

  if (params.mode === "verify") {
    const [r4, r5] = await Promise.allSettled([
      fetchOrgTeamsPost(ctx, params),
      fetchSourceTeamPost(ctx, params),
    ]);
    postOrgTeams = r4.status === "fulfilled" ? r4.value : [];
    postSourceTeam = r5.status === "fulfilled" ? r5.value : null;
    if (r4.status === "rejected") degraded.push("PostMigrationTeams");
    if (r5.status === "rejected") degraded.push("SourceTeamPost");
  }

  // Steps t1–t6: Transform
  const baseline = extractSourceTeamBaseline(sourceTeam);
  const conflictCheck = computeConflictCheck(orgTeams, params.new_team_slugs);
  const memberMapping = computeMemberMappingValidation(sourceMembers, params.migration_mapping ?? null);
  const postRoster = computePostMigrationRoster(postOrgTeams, params.new_team_slugs, baseline);
  const decommission = computeDecommissionStatus(postSourceTeam);
  const migrationRecord = buildMigrationRecord(baseline, conflictCheck, memberMapping, postRoster, decommission, sourceMembers);

  // Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const contextLine = `Migration verifier: ${params.source_team_slug} → [${params.new_team_slugs.join(", ")}] in org/${params.organization_slug}`;
  const rawContent = `${contextLine}\n\n${formatContent(migrationRecord, maxResults)}`;
  const total = sourceMembers.length;
  const shown = Math.min(total, maxResults);
  const { content: trimmed, pagination } = enforceTokenBudget(rawContent, budget, total, shown, 0);

  const hints = buildHints(migrationRecord, degraded);

  return { content: trimmed, hints, pagination };
};

void TeamMigrationVerifierInput;
