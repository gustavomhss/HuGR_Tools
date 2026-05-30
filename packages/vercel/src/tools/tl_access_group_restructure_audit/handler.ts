import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { AccessGroupRestructureAuditInput } from "./schema.js";
import type {
  AccessGroupRestructureAuditParams,
  AccessGroupItem,
  AccessGroupMember,
  AccessGroupProject,
  TeamItem,
  ProjectItem,
  EnrichedMember,
  EnrichedProject,
  MigrationDelta,
} from "./types.js";
import {
  formatCSV,
  enforceTokenBudget,
  getTokenBudget,
  getMaxResults,
} from "../../adapter/vercel-output.js";
import { noDataError, validateRequiredString, isVercelFeatureError, featureNotAvailableResult } from "../../adapter/vercel-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchAccessGroups(
  ctx: ToolContext<VercelClient>,
  params: { team_id: string; limit: number },
): Promise<{ accessGroups: AccessGroupItem[] }> {
  return ctx.provider.get<{ accessGroups: AccessGroupItem[] }>(
    "/v1/access-groups",
    { teamId: params.team_id, limit: String(params.limit ?? 100) },
  );
}

async function fetchSourceGroup(
  ctx: ToolContext<VercelClient>,
  params: { source_group_id: string; team_id: string },
): Promise<AccessGroupItem> {
  return ctx.provider.get<AccessGroupItem>(
    `/v1/access-groups/${params.source_group_id}`,
    { teamId: params.team_id },
  );
}

async function fetchTargetGroup(
  ctx: ToolContext<VercelClient>,
  params: { target_group_id: string; team_id: string },
): Promise<AccessGroupItem> {
  return ctx.provider.get<AccessGroupItem>(
    `/v1/access-groups/${params.target_group_id}`,
    { teamId: params.team_id },
  );
}

async function fetchSourceMembers(
  ctx: ToolContext<VercelClient>,
  params: { source_group_id: string; team_id: string },
): Promise<{ members: AccessGroupMember[] }> {
  return ctx.provider.get<{ members: AccessGroupMember[] }>(
    `/v1/access-groups/${params.source_group_id}/members`,
    { teamId: params.team_id },
  );
}

async function fetchSourceProjects(
  ctx: ToolContext<VercelClient>,
  params: { source_group_id: string; team_id: string },
): Promise<{ projects: AccessGroupProject[] }> {
  return ctx.provider.get<{ projects: AccessGroupProject[] }>(
    `/v1/access-groups/${params.source_group_id}/projects`,
    { teamId: params.team_id },
  );
}

async function fetchTeams(
  ctx: ToolContext<VercelClient>,
  params: { team_id: string },
): Promise<{ teams: TeamItem[] }> {
  return ctx.provider.get<{ teams: TeamItem[] }>("/v2/teams", {
    teamId: params.team_id,
  });
}

async function fetchProjectsList(
  ctx: ToolContext<VercelClient>,
  params: { team_id: string },
): Promise<{ projects: ProjectItem[] }> {
  return ctx.provider.get<{ projects: ProjectItem[] }>("/v9/projects", {
    teamId: params.team_id,
  });
}

// ─── Derive / Compute helpers ─────────────────────────────────────

function deriveEnrichedMembers(
  members: AccessGroupMember[],
  teams: TeamItem[],
  teamId: string,
): EnrichedMember[] {
  const matchedTeam = teams.find((t) => t.id === teamId);
  const teamName = matchedTeam ? matchedTeam.name : null;
  return [...members]
    .sort((a, b) => a.username.localeCompare(b.username))
    .map((m) => ({
      uid: m.uid,
      username: m.username,
      email: m.email,
      role: m.role,
      team_name: teamName,
    }));
}

function deriveEnrichedProjects(
  projects: AccessGroupProject[],
  allProjects: ProjectItem[],
): EnrichedProject[] {
  const projectMap = new Map(allProjects.map((p) => [p.id, p]));
  return [...projects]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((p) => {
      const matched = projectMap.get(p.projectId);
      return {
        projectId: p.projectId,
        name: p.name,
        role: p.role,
        framework: matched ? matched.framework : null,
        live: matched !== undefined ? matched.live : null,
      };
    });
}

function computeMigrationDelta(
  sourceGroup: AccessGroupItem,
  targetGroup: AccessGroupItem,
  members: AccessGroupMember[],
  projects: AccessGroupProject[],
): MigrationDelta {
  const memberCount = members.length;
  const needsMigrationCount = projects.length;
  const sourceProjectCount = sourceGroup.projectCount;
  const targetProjectCount = targetGroup.projectCount;
  const coveragePct = parseFloat(
    ((needsMigrationCount / Math.max(sourceProjectCount, 1)) * 100).toFixed(1),
  );
  return {
    source_group_name: sourceGroup.name,
    target_group_name: targetGroup.name,
    member_count: memberCount,
    needs_migration_count: needsMigrationCount,
    source_project_count: sourceProjectCount,
    target_project_count: targetProjectCount,
    migration_coverage_pct: coveragePct,
  };
}

// ─── Format helpers ───────────────────────────────────────────────

function formatMigrationOverview(
  source: AccessGroupItem,
  target: AccessGroupItem,
): string {
  return [
    `Source Group: ${source.name} (${source.id})`,
    `Source Projects: ${source.projectCount}`,
    `Source Created: ${source.createdAt}`,
    `Target Group: ${target.name} (${target.id})`,
    `Target Projects: ${target.projectCount}`,
    `Target Created: ${target.createdAt}`,
  ].join("\n");
}

function formatMembersTable(
  members: EnrichedMember[],
  maxResults: number,
): string {
  if (members.length === 0) return "No members to migrate.";
  const shown = members.slice(0, maxResults);
  const headers = ["uid", "username", "email", "role", "team_name"];
  const rows: Record<string, string>[] = shown.map((m) => ({
    "uid": m.uid,
    "username": m.username,
    "email": m.email,
    "role": m.role,
    "team_name": m.team_name ?? "—",
  }));
  return formatCSV(headers, rows);
}

function formatProjectsTable(
  projects: EnrichedProject[],
  maxResults: number,
): string {
  if (projects.length === 0) return "No projects to reassign.";
  const shown = projects.slice(0, maxResults);
  const headers = ["projectId", "name", "framework", "role", "live"];
  const rows: Record<string, string>[] = shown.map((p) => ({
    "projectId": p.projectId,
    "name": p.name,
    "framework": p.framework ?? "—",
    "role": p.role,
    "live": p.live !== null ? String(p.live) : "—",
  }));
  return formatCSV(headers, rows);
}

function formatDeltaKV(delta: MigrationDelta): string {
  return [
    `Members to Migrate: ${delta.member_count}`,
    `Projects to Reassign: ${delta.needs_migration_count}`,
    `Source Project Count: ${delta.source_project_count}`,
    `Target Project Count: ${delta.target_project_count}`,
    `Migration Coverage: ${delta.migration_coverage_pct}%`,
  ].join("\n");
}

function buildContent(
  sourceGroup: AccessGroupItem,
  targetGroup: AccessGroupItem,
  enrichedMembers: EnrichedMember[],
  enrichedProjects: EnrichedProject[],
  migrationDelta: MigrationDelta,
  maxResults: number,
): string {
  const contextLine = `Restructure audit: '${sourceGroup.name}' → '${targetGroup.name}' | ${migrationDelta.member_count} members, ${migrationDelta.needs_migration_count} projects to migrate`;
  return [
    contextLine,
    "## Migration Overview",
    formatMigrationOverview(sourceGroup, targetGroup),
    "## Members to Migrate",
    formatMembersTable(enrichedMembers, maxResults),
    "## Projects to Reassign",
    formatProjectsTable(enrichedProjects, maxResults),
    "## Migration Delta",
    formatDeltaKV(migrationDelta),
  ].join("\n\n");
}

// ─── Handler ──────────────────────────────────────────────────────

export const accessGroupRestructureAuditHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<VercelClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as AccessGroupRestructureAuditParams;
  validateRequiredString(params.source_group_id, "source_group_id");
  validateRequiredString(params.target_group_id, "target_group_id");
  validateRequiredString(params.team_id, "team_id");

  // Wave 1: no-dependency fetches (c1, c6, c7)
  const [r1, r6, r7] = await Promise.allSettled([
    fetchAccessGroups(ctx, params),
    fetchTeams(ctx, params),
    fetchProjectsList(ctx, params),
  ]);

  if (r1.status === "rejected") {
    const featureMsg = isVercelFeatureError(r1.reason);
    if (featureMsg) return featureNotAvailableResult("Access Group Restructure Audit", featureMsg);
    throw noDataError("AccessGroup", `team ${params.team_id} access groups`);
  }

  const degraded: string[] = [];
  const teams = r6.status === "fulfilled" ? (r6.value.teams ?? []) : [];
  if (r6.status === "rejected") degraded.push("Team");
  const allProjects =
    r7.status === "fulfilled" ? (r7.value.projects ?? []) : [];
  if (r7.status === "rejected") degraded.push("Project");

  // Wave 2: source and target group details (c2, c3) — both CRITICAL
  const [r2, r3] = await Promise.allSettled([
    fetchSourceGroup(ctx, params),
    fetchTargetGroup(ctx, params),
  ]);

  if (r2.status === "rejected") {
    const featureMsg = isVercelFeatureError(r2.reason);
    if (featureMsg) return featureNotAvailableResult("Access Group Restructure Audit", featureMsg);
    throw noDataError("AccessGroup", `source group ${params.source_group_id}`);
  }
  if (r3.status === "rejected") {
    const featureMsg = isVercelFeatureError(r3.reason);
    if (featureMsg) return featureNotAvailableResult("Access Group Restructure Audit", featureMsg);
    throw noDataError("AccessGroup", `target group ${params.target_group_id}`);
  }

  const sourceGroup = r2.value;
  const targetGroup = r3.value;

  if (!sourceGroup.id || !targetGroup.id) {
    throw noDataError("AccessGroup", "group detail validation");
  }

  // Wave 3: source group members and projects (c4, c5) — both CRITICAL
  const [r4, r5] = await Promise.allSettled([
    fetchSourceMembers(ctx, params),
    fetchSourceProjects(ctx, params),
  ]);

  if (r4.status === "rejected") {
    const featureMsg = isVercelFeatureError(r4.reason);
    if (featureMsg) return featureNotAvailableResult("Access Group Restructure Audit", featureMsg);
    throw noDataError(
      "AccessGroupMember",
      `source group ${params.source_group_id}`,
    );
  }
  if (r5.status === "rejected") {
    const featureMsg = isVercelFeatureError(r5.reason);
    if (featureMsg) return featureNotAvailableResult("Access Group Restructure Audit", featureMsg);
    throw noDataError(
      "AccessGroupProject",
      `source group ${params.source_group_id}`,
    );
  }

  const sourceMembers = r4.value.members ?? [];
  const sourceProjects = r5.value.projects ?? [];

  // Transform: t4, t5, t6
  const enrichedMembers = deriveEnrichedMembers(
    sourceMembers,
    teams,
    params.team_id,
  );
  const enrichedProjects = deriveEnrichedProjects(sourceProjects, allProjects);
  const migrationDelta = computeMigrationDelta(
    sourceGroup,
    targetGroup,
    sourceMembers,
    sourceProjects,
  );

  // Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = enrichedMembers.length + enrichedProjects.length;
  const shown =
    Math.min(enrichedMembers.length, maxResults) +
    Math.min(enrichedProjects.length, maxResults);
  const content = buildContent(
    sourceGroup,
    targetGroup,
    enrichedMembers,
    enrichedProjects,
    migrationDelta,
    maxResults,
  );
  const { content: trimmed, pagination } = enforceTokenBudget(
    content,
    budget,
    total,
    shown,
    0,
  );

  // Hints
  const hints: string[] = [
    "Access group member re-assignment requires PATCH /v1/access-groups/{accessGroupIdOrName}/members/{uid} for each member — this tool provides the list only, no writes are performed",
    "Project re-assignment requires DELETE /v1/access-groups/{accessGroupIdOrName}/projects/{projectId} from source and POST /v1/access-groups/{accessGroupIdOrName}/projects to target — execute after reviewing this audit",
    "Access groups are team-scoped — all API calls require the teamId query parameter; operations without it will target the personal account",
  ];
  if (sourceMembers.length === 0) {
    hints.push(
      `Source group '${sourceGroup.name}' has no members — only project reassignment is needed for this migration`,
    );
  }
  if (sourceProjects.length === 0) {
    hints.push(
      `Source group '${sourceGroup.name}' has no project assignments — only member migration is needed for this restructure`,
    );
  }
  if (targetGroup.projectCount > 0) {
    hints.push(
      `Target group '${targetGroup.name}' already has ${targetGroup.projectCount} project assignments — verify there are no duplicate project assignments after migration`,
    );
  }
  if (migrationDelta.migration_coverage_pct < 100) {
    hints.push(
      `API returned ${sourceProjects.length} of ${sourceGroup.projectCount} source group projects (${migrationDelta.migration_coverage_pct}%) — use pagination (limit parameter) for full coverage if counts do not match`,
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};

void AccessGroupRestructureAuditInput;
