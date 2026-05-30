import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { MemberAccessLifecycleInput } from "./schema.js";
import type {
  MemberAccessLifecycleParams,
  TeamMember,
  AccessGroup,
  GroupMember,
  GroupMembershipEntry,
  ActionItem,
  VerificationResult,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/vercel-output.js";
import { noDataError, validateRequiredString, isVercelFeatureError, featureNotAvailableResult } from "../../adapter/vercel-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchTeamMembers(ctx: ToolContext<VercelClient>, teamId: string): Promise<TeamMember[]> {
  const all: TeamMember[] = [];
  let cursor: number | undefined;
  do {
    const qp: Record<string, string> = { limit: "100" };
    if (cursor !== undefined) qp["until"] = String(cursor);
    const resp = await ctx.provider.get<
      TeamMember[] | { members: TeamMember[]; pagination?: { count: number; next: number | null } }
    >(`/v1/teams/${teamId}/members`, qp);
    // API returns flat array [], not {members: [...]}
    if (Array.isArray(resp)) {
      all.push(...resp);
      break;
    }
    all.push(...(resp.members ?? []));
    cursor = resp.pagination?.next ?? undefined;
  } while (cursor !== undefined);
  return all;
}

async function fetchAccessGroups(ctx: ToolContext<VercelClient>, teamId: string): Promise<AccessGroup[]> {
  const resp = await ctx.provider.get<{ accessGroups: AccessGroup[] }>(
    `/v1/access-groups`,
    { teamId, limit: "100" },
  );
  return resp.accessGroups ?? [];
}

async function fetchGroupMembers(
  ctx: ToolContext<VercelClient>,
  teamId: string,
  groupId: string,
): Promise<GroupMember[]> {
  const resp = await ctx.provider.get<{ members: GroupMember[] }>(
    `/v1/access-groups/${groupId}/members`,
    { teamId },
  );
  return resp.members ?? [];
}

// ─── Transform helpers ───────────────────────────────────────────

function computeTargetMember(
  members: TeamMember[],
  memberUid: string,
): { targetMember: TeamMember | null; teamMembershipStatus: string } {
  const target = members.find(
    m => m.uid === memberUid || m.email.toLowerCase() === memberUid.toLowerCase(),
  ) ?? null;
  return { targetMember: target, teamMembershipStatus: target ? "PRESENT" : "ABSENT" };
}

function computeRelevantGroups(groups: AccessGroup[], filterNames: string[] | null): AccessGroup[] {
  if (!filterNames || filterNames.length === 0) return groups;
  const lower = filterNames.map(n => n.toLowerCase());
  return groups.filter(g => lower.includes(g.name.toLowerCase()));
}

function computeGroupMembershipMap(
  groups: AccessGroup[],
  results: PromiseSettledResult<GroupMember[]>[],
  targetMember: TeamMember | null,
  memberUid: string,
): GroupMembershipEntry[] {
  return groups.map((g, i) => {
    const r = results[i];
    if (!r || r.status === "rejected") {
      return { groupId: g.id, groupName: g.name, isMember: null, memberRole: null, fetchError: true };
    }
    const found = r.value.find(
      m => m.uid === (targetMember?.uid ?? "") || m.email?.toLowerCase() === memberUid.toLowerCase(),
    );
    return {
      groupId: g.id,
      groupName: g.name,
      isMember: found !== undefined,
      memberRole: found?.role ?? null,
      fetchError: false,
    };
  });
}

function computeVerificationResult(
  teamMembershipStatus: string,
  groupMap: GroupMembershipEntry[],
  mode: string,
): VerificationResult {
  const groupsWithMember = groupMap.filter(g => g.isMember === true);
  const groupsMissingMember = groupMap.filter(g => g.isMember === false);
  const hasUnknown = groupMap.some(g => g.isMember === null);
  const action_items: ActionItem[] = [];
  let overall_verdict: "PASS" | "FAIL" | "PARTIAL";

  if (mode === "onboard") {
    if (teamMembershipStatus === "PRESENT" && groupsMissingMember.length === 0 && !hasUnknown) {
      overall_verdict = "PASS";
    } else if (hasUnknown) {
      overall_verdict = "PARTIAL";
    } else {
      overall_verdict = "FAIL";
    }
    if (teamMembershipStatus === "ABSENT") action_items.push({ action: "ADD_TO_TEAM" });
    for (const g of groupMap) {
      if (g.isMember === false) action_items.push({ action: "ADD_TO_GROUP", groupName: g.groupName });
      else if (g.isMember === null) action_items.push({ action: "ADD_TO_GROUP", groupName: g.groupName, status: "UNKNOWN" });
    }
  } else {
    if (teamMembershipStatus === "ABSENT" && groupsWithMember.length === 0 && !hasUnknown) {
      overall_verdict = "PASS";
    } else if (hasUnknown) {
      overall_verdict = "PARTIAL";
    } else {
      overall_verdict = "FAIL";
    }
    if (teamMembershipStatus === "PRESENT") action_items.push({ action: "REMOVE_FROM_TEAM" });
    for (const g of groupMap) {
      if (g.isMember === true) action_items.push({ action: "REMOVE_FROM_GROUP", groupName: g.groupName });
    }
  }

  return { overall_verdict, action_items, groupsWithMember, groupsMissingMember };
}

// ─── Format helpers ──────────────────────────────────────────────

function buildContent(
  params: MemberAccessLifecycleParams,
  teamMembershipStatus: string,
  targetMember: TeamMember | null,
  shownGroups: GroupMembershipEntry[],
  totalGroups: number,
  result: VerificationResult,
): string {
  const mode = params.mode ?? "onboard";
  const contextLine = `Member access lifecycle check for ${params.member_uid} in team ${params.team_id} | Mode: ${mode} | Groups checked: ${totalGroups}`;
  const memberLines = [
    `Member UID: ${params.member_uid}`,
    `Status: ${teamMembershipStatus}`,
    ...(targetMember
      ? [`Role: ${targetMember.role}`, `Joined via: ${targetMember.joinedFrom?.origin ?? "unknown"}`]
      : []),
  ];
  const headers = ["Group Name", "Member Status", "Role", "Group ID"];
  const rows: Record<string, string>[] = shownGroups.map(g => ({
    "Group Name": g.groupName,
    "Member Status": g.isMember === null ? "UNKNOWN" : g.isMember ? "PRESENT" : "ABSENT",
    "Role": g.memberRole ?? "-",
    "Group ID": g.groupId,
  }));
  const verificationLines = [
    `Mode: ${mode}`,
    `Verdict: ${result.overall_verdict}`,
    `Groups Checked: ${totalGroups}`,
  ];
  const actionLines = result.action_items.length > 0
    ? result.action_items.map(
        item => `- ${item.action}${item.groupName ? `: ${item.groupName}` : ""}${item.status ? ` [${item.status}]` : ""}`,
      )
    : ["(none)"];
  return [
    contextLine, "",
    "## Team Membership", ...memberLines, "",
    "## Access Group Assignments",
    shownGroups.length > 0 ? formatCSV(headers, rows) : "(no access groups to check)",
    "",
    "## Verification Result", ...verificationLines, "",
    "## Action Items", ...actionLines,
  ].join("\n");
}

function buildHints(
  params: MemberAccessLifecycleParams,
  teamMembershipStatus: string,
  result: VerificationResult,
): string[] {
  const mode = params.mode ?? "onboard";
  const hints: string[] = [
    "Team membership and access group membership are independent: a user can be in the team without being in any access group.",
    "Access group role values: 'MEMBER' grants scoped project access; 'ADMIN' grants full project access within the group.",
    "Onboard mode PASS requires: member PRESENT in team AND PRESENT in all specified access groups.",
    "Offboard mode PASS requires: member ABSENT from team AND ABSENT from all access groups.",
  ];
  if (mode === "offboard" && teamMembershipStatus === "PRESENT") {
    hints.push(`Member ${params.member_uid} is still active in the team — team membership must be revoked before offboarding is complete.`);
  }
  if (mode === "onboard" && teamMembershipStatus === "ABSENT") {
    hints.push(`Member ${params.member_uid} not found in team — ensure the invite was accepted or the UID/email is correct.`);
  }
  if (mode === "offboard" && result.groupsWithMember.length > 0) {
    hints.push(`${result.groupsWithMember.length} access group(s) still contain the member and must be cleaned up: ${result.groupsWithMember.map(g => g.groupName).join(", ")}.`);
  }
  if (mode === "onboard" && result.groupsMissingMember.length > 0) {
    hints.push(`${result.groupsMissingMember.length} access group(s) are missing the member — assignment may be incomplete: ${result.groupsMissingMember.map(g => g.groupName).join(", ")}.`);
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const memberAccessLifecycleHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<VercelClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as MemberAccessLifecycleParams;
  validateRequiredString(params.team_id, "team_id");
  validateRequiredString(params.member_uid, "member_uid");

  // Step 1: Fetch c1 + c2 in parallel
  const [r1, r2] = await Promise.allSettled([
    fetchTeamMembers(ctx, params.team_id),
    fetchAccessGroups(ctx, params.team_id),
  ]);

  if (r1.status === "rejected") {
    const featureMsg = isVercelFeatureError(r1.reason);
    if (featureMsg) return featureNotAvailableResult("Member Access Lifecycle", featureMsg);
    throw r1.reason as Error;
  }
  if (r2.status === "rejected") {
    const featureMsg = isVercelFeatureError(r2.reason);
    if (featureMsg) return featureNotAvailableResult("Member Access Lifecycle", featureMsg);
    throw r2.reason as Error;
  }

  const allMembers = r1.value;
  const allGroups = r2.value;

  // Step 2: Transform t1 + t2
  const { targetMember, teamMembershipStatus } = computeTargetMember(allMembers, params.member_uid);
  const relevantGroups = computeRelevantGroups(allGroups, params.access_group_names);

  if (params.access_group_names && params.access_group_names.length > 0 && relevantGroups.length === 0) {
    return featureNotAvailableResult("Member Access Lifecycle", `No access groups matching the specified names found in team ${params.team_id}. Verify the group names exist.`);
  }

  // Step 3: Fetch c3 fan-out in parallel
  const c3Results = await Promise.allSettled(
    relevantGroups.map(g => fetchGroupMembers(ctx, params.team_id, g.id)),
  );

  // Step 4: Transform t3 + t4
  const groupMembershipMap = computeGroupMembershipMap(relevantGroups, c3Results, targetMember, params.member_uid);
  const verificationResult = computeVerificationResult(teamMembershipStatus, groupMembershipMap, params.mode ?? "onboard");

  // Step 5: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const totalGroups = groupMembershipMap.length;
  const shownGroups = groupMembershipMap.slice(0, maxResults);

  const content = buildContent(params, teamMembershipStatus, targetMember, shownGroups, totalGroups, verificationResult);
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, totalGroups, shownGroups.length, 0);

  // Step 6: Build hints
  const hints = buildHints(params, teamMembershipStatus, verificationResult);

  return { content: trimmed, hints, pagination };
};

void MemberAccessLifecycleInput;
