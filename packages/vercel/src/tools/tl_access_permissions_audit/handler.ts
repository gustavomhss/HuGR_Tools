import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { AccessPermissionsAuditInput } from "./schema.js";
import type {
  AccessPermissionsAuditParams,
  TeamMembersResponse,
  AccessGroupsResponse,
  AccessGroupDetail,
  AccessGroupMembersResponse,
  AccessGroupMember,
  EnrichedGroup,
  AuditResult,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/vercel-output.js";
import { noDataError, validateRequiredString, isVercelFeatureError, featureNotAvailableResult } from "../../adapter/vercel-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchTeamMembers(
  ctx: ToolContext<VercelClient>,
  params: { teamId: string },
): Promise<TeamMembersResponse> {
  const resp = await ctx.provider.get<TeamMembersResponse | unknown[]>(
    `/v1/teams/${params.teamId}/members`,
    { limit: "100" },
  );
  // API returns flat array [], not {members: [...]}
  if (Array.isArray(resp)) {
    return { members: resp as TeamMembersResponse["members"], pagination: { count: resp.length, next: null } };
  }
  return resp as TeamMembersResponse;
}

async function fetchAccessGroups(
  ctx: ToolContext<VercelClient>,
  params: { teamId: string },
): Promise<AccessGroupsResponse> {
  return ctx.provider.get<AccessGroupsResponse>(
    `/v1/access-groups`,
    { teamId: params.teamId, limit: "100" },
  );
}

async function fetchAccessGroupDetail(
  ctx: ToolContext<VercelClient>,
  params: { teamId: string; groupId: string },
): Promise<AccessGroupDetail | null> {
  try {
    return await ctx.provider.get<AccessGroupDetail>(
      `/v1/access-groups/${params.groupId}`,
      { teamId: params.teamId },
    );
  } catch {
    return null;
  }
}

async function fetchAccessGroupMembers(
  ctx: ToolContext<VercelClient>,
  params: { teamId: string; groupId: string },
): Promise<AccessGroupMember[]> {
  try {
    const resp = await ctx.provider.get<AccessGroupMembersResponse>(
      `/v1/access-groups/${params.groupId}/members`,
      { teamId: params.teamId, limit: "100" },
    );
    return resp.members ?? [];
  } catch {
    return [];
  }
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeQuarterlyAudit(groups: EnrichedGroup[]): AuditResult {
  const complianceRows = groups
    .flatMap((g) =>
      g.members.map((m) => ({
        groupName: g.name,
        groupId: g.id,
        memberUid: m.uid,
        memberUsername: m.username,
        memberEmail: m.email,
        memberRole: m.role,
        projectCount: g.projectCount,
        groupCreatedAt: g.createdAt,
      })),
    )
    .sort((a, b) => {
      const gc = a.groupName.localeCompare(b.groupName);
      return gc !== 0 ? gc : a.memberUsername.localeCompare(b.memberUsername);
    });

  const totalMembers = complianceRows.length;
  const totalProjects = groups.reduce((sum, g) => sum + g.projectCount, 0);

  return {
    mode: "quarterly_audit",
    complianceRows,
    summary: {
      totalGroups: groups.length,
      totalMembers,
      totalProjects,
      auditMode: "quarterly_audit",
    },
  };
}

function computeGhostSweep(
  groups: EnrichedGroup[],
  activeMemberSet: Set<string>,
): AuditResult {
  const ghostEntries = groups
    .flatMap((g) =>
      g.members
        .filter((m) => !activeMemberSet.has(m.uid))
        .map((m) => ({
          accessGroupName: g.name,
          accessGroupId: g.id,
          ghostUid: m.uid,
          ghostUsername: m.username,
          ghostEmail: m.email,
          ghostRole: m.role,
        })),
    )
    .sort((a, b) => {
      const gc = a.accessGroupName.localeCompare(b.accessGroupName);
      return gc !== 0 ? gc : a.ghostUsername.localeCompare(b.ghostUsername);
    });

  const totalMembersScanned = groups.reduce((sum, g) => sum + g.members.length, 0);
  const affectedGroupCount = new Set(ghostEntries.map((e) => e.accessGroupId)).size;

  return {
    mode: "ghost_sweep",
    ghostEntries,
    summary: {
      totalGroupsScanned: groups.length,
      totalMembersScanned,
      ghostCount: ghostEntries.length,
      affectedGroupCount,
      sweepMode: "ghost_sweep",
    },
  };
}

// ─── Handler ─────────────────────────────────────────────────────

export const accessPermissionsAuditHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<VercelClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as AccessPermissionsAuditParams;
  validateRequiredString(params.team_id, "team_id");
  const mode = params.mode ?? "quarterly_audit";

  // ── Step 1: Fetch team members + access groups in parallel ──
  const [membersResult, groupsResult] = await Promise.allSettled([
    fetchTeamMembers(ctx, { teamId: params.team_id }),
    fetchAccessGroups(ctx, { teamId: params.team_id }),
  ]);

  if (membersResult.status === "rejected") {
    const featureMsg = isVercelFeatureError(membersResult.reason);
    if (featureMsg) return featureNotAvailableResult("Access Permissions Audit", featureMsg);
    throw noDataError("TeamMember", `team ${params.team_id}`);
  }
  if (groupsResult.status === "rejected") {
    const featureMsg = isVercelFeatureError(groupsResult.reason);
    if (featureMsg) return featureNotAvailableResult("Access Permissions Audit", featureMsg);
    throw noDataError("AccessGroup", `team ${params.team_id}`);
  }

  const membersResp = membersResult.value;
  const groupsResp = groupsResult.value;

  // t1: Build active member set
  const activeMemberSet = new Set<string>((membersResp.members ?? []).map((m) => m.uid));

  // t2: Extract and optionally filter groups
  let rawGroups = groupsResp.accessGroups ?? [];
  if (params.access_group_id) {
    rawGroups = rawGroups.filter((g) => g.id === params.access_group_id);
    if (rawGroups.length === 0) {
      return featureNotAvailableResult("Access Permissions Audit", `Access group '${params.access_group_id}' not found in team ${params.team_id}. Verify the group ID exists.`);
    }
  }

  // ── Step 2: Fan-out c4 + c5 per group ──────────────────────
  const groupIds = rawGroups.map((g) => g.id);

  const [detailResults, membersResults] = await Promise.all([
    Promise.allSettled(
      groupIds.map((id) => fetchAccessGroupDetail(ctx, { teamId: params.team_id, groupId: id })),
    ),
    Promise.allSettled(
      groupIds.map((id) => fetchAccessGroupMembers(ctx, { teamId: params.team_id, groupId: id })),
    ),
  ]);

  // t3: Enrich groups with detail
  const detailMap = new Map<string, AccessGroupDetail | null>();
  groupIds.forEach((id, i) => {
    const r = detailResults[i];
    detailMap.set(id, r !== undefined && r.status === "fulfilled" ? r.value : null);
  });

  // t4: Attach members to each group
  const membersMap = new Map<string, AccessGroupMember[]>();
  groupIds.forEach((id, i) => {
    const r = membersResults[i];
    membersMap.set(id, r !== undefined && r.status === "fulfilled" ? r.value : []);
  });

  const enrichedGroups: EnrichedGroup[] = rawGroups.map((g) => {
    const detail = detailMap.get(g.id) ?? null;
    return {
      id: g.id,
      name: g.name,
      teamId: g.teamId,
      projectCount: g.projectCount,
      createdAt: g.createdAt,
      memberCount: detail?.memberCount ?? null,
      updatedAt: detail?.updatedAt ?? null,
      members: membersMap.get(g.id) ?? [],
    };
  });

  // t5: Compute audit result
  const auditResult: AuditResult =
    mode === "ghost_sweep"
      ? computeGhostSweep(enrichedGroups, activeMemberSet)
      : computeQuarterlyAudit(enrichedGroups);

  // ── Step 3: Format output ───────────────────────────────────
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

  let content: string;
  let total: number;
  let shownCount: number;

  const contextLine = `Auditing ${rawGroups.length} access groups for team ${params.team_id} — mode: ${mode}`;

  if (auditResult.mode === "quarterly_audit") {
    const rows = auditResult.complianceRows;
    total = rows.length;
    const shown = rows.slice(pageOffset, pageOffset + maxResults);
    shownCount = shown.length;

    const headers = ["Group Name", "Group ID", "Member", "Email", "Role", "Projects", "Group Created At"];
    const csvRows: Record<string, string>[] = shown.map((r) => ({
      "Group Name": r.groupName,
      "Group ID": r.groupId,
      "Member": r.memberUsername,
      "Email": r.memberEmail,
      "Role": r.memberRole,
      "Projects": String(r.projectCount),
      "Group Created At": r.groupCreatedAt,
    }));

    const summaryLines = [
      `totalGroups: ${auditResult.summary.totalGroups}`,
      `totalMembers: ${auditResult.summary.totalMembers}`,
      `totalProjects: ${auditResult.summary.totalProjects}`,
      `auditMode: ${auditResult.summary.auditMode}`,
    ].join("\n");

    content = `${contextLine}\n\n## Access Group Inventory (Quarterly Audit)\n\n${formatCSV(headers, csvRows)}\n\n## Audit Summary\n\n${summaryLines}`;
  } else {
    const entries = auditResult.ghostEntries;
    total = entries.length;

    if (total === 0) {
      shownCount = 0;
      const summaryLines = [
        `totalGroupsScanned: ${auditResult.summary.totalGroupsScanned}`,
        `totalMembersScanned: ${auditResult.summary.totalMembersScanned}`,
        `ghostCount: 0`,
        `affectedGroupCount: 0`,
        `sweepMode: ghost_sweep`,
      ].join("\n");
      content = `${contextLine}\n\n## Ghost Members Detected (Ghost Sweep)\n\nNo ghost members found.\n\n## Audit Summary\n\n${summaryLines}`;
    } else {
      const shown = entries.slice(pageOffset, pageOffset + maxResults);
      shownCount = shown.length;

      const headers = ["Access Group", "Group ID", "Ghost User", "Email", "Role"];
      const csvRows: Record<string, string>[] = shown.map((e) => ({
        "Access Group": e.accessGroupName,
        "Group ID": e.accessGroupId,
        "Ghost User": e.ghostUsername,
        "Email": e.ghostEmail,
        "Role": e.ghostRole,
      }));

      const summaryLines = [
        `totalGroupsScanned: ${auditResult.summary.totalGroupsScanned}`,
        `totalMembersScanned: ${auditResult.summary.totalMembersScanned}`,
        `ghostCount: ${auditResult.summary.ghostCount}`,
        `affectedGroupCount: ${auditResult.summary.affectedGroupCount}`,
        `sweepMode: ghost_sweep`,
      ].join("\n");

      content = `${contextLine}\n\n## Ghost Members Detected (Ghost Sweep)\n\n${formatCSV(headers, csvRows)}\n\n## Audit Summary\n\n${summaryLines}`;
    }
  }

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, total, shownCount, pageOffset,
  );
  const nextOffset = pageOffset + shownCount;
  const finalPagination = nextOffset < total
    ? { ...pagination, hasMore: true, nextCursor: Buffer.from(JSON.stringify({ offset: nextOffset })).toString("base64") }
    : pagination;

  // ── Step 4: Hints ───────────────────────────────────────────
  const hints: string[] = [
    "Access group membership does not expire automatically — users retain group access until explicitly removed via the Vercel dashboard or API.",
    "Ghost users are defined as: members present in an access group whose UID is not found in the active team member roster returned by /v1/teams/{teamId}/members.",
    "Access groups are team-scoped. Members inherit project access for all projects assigned to the group — remove the group assignment to revoke all scoped project permissions at once.",
    "listAccessGroupMembers performs one API call per access group (N+1 fan-out). For teams with many groups (>20), execution time scales linearly.",
  ];

  if (auditResult.mode === "ghost_sweep" && auditResult.summary.ghostCount > 0) {
    hints.push(
      `${auditResult.summary.ghostCount} ghost users detected across ${auditResult.summary.affectedGroupCount} access groups — these accounts still have project access and should be reviewed for immediate removal.`,
    );
  }

  if (rawGroups.length === 0) {
    hints.push(
      "No access groups found for this team. Project access may be managed directly at the project member level rather than through groups.",
    );
  }

  if (
    auditResult.mode === "quarterly_audit" &&
    auditResult.summary.totalMembers > 0
  ) {
    hints.push(
      `Quarterly audit complete. This report contains ${auditResult.summary.totalMembers} member-group rows across ${auditResult.summary.totalGroups} groups — suitable for SOC 2 evidence attachment for the current access review period.`,
    );
  }

  if (
    auditResult.mode === "ghost_sweep" &&
    auditResult.summary.ghostCount === 0
  ) {
    hints.push(
      `No ghost users detected. All ${auditResult.summary.totalMembersScanned} access group members across ${auditResult.summary.totalGroupsScanned} groups are active team members.`,
    );
  }

  return { content: trimmed, hints, pagination: finalPagination };
};

void AccessPermissionsAuditInput;
