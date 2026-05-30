import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { SsoLockoutDiagnosisInput } from "./schema.js";
import type {
  SsoLockoutDiagnosisParams,
  TeamMember,
  TeamInvitation,
  TeamResponse,
  MembersResponse,
  InvitesResponse,
  LockoutVerdict,
  TeamSamlConfig,
} from "./types.js";
import { enforceTokenBudget, getTokenBudget } from "../../adapter/vercel-output.js";
import { noDataError, validateRequiredString } from "../../adapter/vercel-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchTeam(ctx: ToolContext<VercelClient>, teamId: string): Promise<TeamResponse> {
  return ctx.provider.get<TeamResponse>(`/v2/teams/${teamId}`);
}

async function fetchMembers(
  ctx: ToolContext<VercelClient>,
  params: { teamId: string; userEmail: string; limit: number },
): Promise<MembersResponse> {
  const queryParams: Record<string, string> = {
    search: params.userEmail,
    limit: String(params.limit ?? 100),
  };
  const response = await ctx.provider.get<MembersResponse | TeamMember[]>(
    `/v1/teams/${params.teamId}/members`,
    queryParams,
  );
  // API returns flat array [], not {members: [...]}
  if (Array.isArray(response)) return { members: response, pagination: { count: response.length, next: null } };
  return response;
}

async function fetchInvites(ctx: ToolContext<VercelClient>, teamId: string): Promise<InvitesResponse> {
  const response = await ctx.provider.get<InvitesResponse | { invites?: TeamInvitation[] }>(
    `/v1/teams/${teamId}/invites`,
  );
  // API returns {invites: [...]} not {invitations: [...]}
  if ("invites" in response && !("invitations" in response)) {
    return { invitations: (response as { invites?: TeamInvitation[] }).invites ?? [] };
  }
  return response as InvitesResponse;
}

// ─── Derive / Compute helpers ─────────────────────────────────────

function filterMemberByEmail(members: TeamMember[], email: string): TeamMember | null {
  return members.find((m) => m.email.toLowerCase() === email.toLowerCase()) ?? null;
}

function filterInviteByEmail(invitations: TeamInvitation[], email: string): TeamInvitation | null {
  return invitations.find((i) => i.email.toLowerCase() === email.toLowerCase()) ?? null;
}

function computeLockoutVerdict(
  teamSaml: TeamSamlConfig,
  member: TeamMember | null,
  invite: TeamInvitation | null,
): LockoutVerdict {
  const membershipStatus =
    member !== null ? "MEMBER" : invite !== null ? "INVITED" : "NOT_MEMBER";
  const samlEnforced = teamSaml.enforced === true;
  const conn = teamSaml.connection;

  let rootCause: LockoutVerdict["rootCause"];
  if (membershipStatus === "NOT_MEMBER" || membershipStatus === "INVITED") {
    rootCause = "MEMBERSHIP_GAP";
  } else if (samlEnforced && (conn === null || conn.status !== "active")) {
    rootCause = "SAML_MISCONFIGURATION";
  } else if (samlEnforced && conn !== null && conn.status === "active") {
    rootCause = "IDP_ESCALATION_REQUIRED";
  } else {
    rootCause = "SSO_NOT_ENFORCED";
  }

  return { membershipStatus, samlEnforced, rootCause, member, invite };
}

function formatDate(ts: number): string {
  return new Date(ts).toISOString().split("T")[0] ?? String(ts);
}

// ─── Format helpers ───────────────────────────────────────────────

function buildOutput(
  team: TeamResponse,
  teamSaml: TeamSamlConfig,
  verdict: LockoutVerdict,
  userEmail: string,
): string {
  const conn = teamSaml.connection;
  const contextLine = `SSO lockout diagnosis for ${userEmail} on team ${team.name} — root cause: ${verdict.rootCause}`;

  const diagSection = [
    `## Lockout Diagnosis`,
    ``,
    `Root Cause: ${verdict.rootCause}`,
    `Membership Status: ${verdict.membershipStatus}`,
    `SAML Enforced: ${String(verdict.samlEnforced)}`,
  ].join("\n");

  const teamSection = [
    `## Team SSO Configuration`,
    ``,
    `Team: ${team.name} (${team.slug})`,
    `Plan: ${team.plan}`,
    `SAML Enforced: ${String(teamSaml.enforced)}`,
    `Connection Status: ${conn?.status ?? "N/A"}`,
    `Connection Type: ${conn?.type ?? "N/A"}`,
    `Issuer: ${conn?.issuer ?? "N/A"}`,
    `Last Updated: ${formatDate(team.updatedAt)}`,
  ].join("\n");

  const memberSection = verdict.member
    ? [
        `## Membership Status`,
        ``,
        `UID: ${verdict.member.uid}`,
        `Email: ${verdict.member.email}`,
        `Role: ${verdict.member.role}`,
        `Confirmed: ${String(verdict.member.confirmed)}`,
        `Joined At: ${formatDate(verdict.member.joinedAt ?? verdict.member.createdAt ?? 0)}`,
      ].join("\n")
    : `## Membership Status\n\nNo active membership found for ${userEmail}`;

  const inviteSection = verdict.invite
    ? [
        `## Pending Invitation`,
        ``,
        `UID: ${verdict.invite.uid}`,
        `Email: ${verdict.invite.email}`,
        `Role: ${verdict.invite.role}`,
        `Created At: ${formatDate(verdict.invite.createdAt)}`,
      ].join("\n")
    : `## Pending Invitation\n\nNo pending invitation found for ${userEmail}`;

  return `${contextLine}\n\n${diagSection}\n\n${teamSection}\n\n${memberSection}\n\n${inviteSection}`;
}

function buildHints(verdict: LockoutVerdict, userEmail: string, degraded: string[]): string[] {
  const hints: string[] = [
    "Vercel SSO enforcement requires the user to be an active team member before SAML login is permitted.",
    "SAML connection status values: 'active' (sign-in allowed), 'inactive' (sign-in blocked), 'pending' (configuration in progress).",
    "Pending invitations do not grant SSO access until the invite is accepted and team membership is confirmed.",
    "If SSO is not enforced on the team, users can sign in via email/password — verify enforcement policy is intentional.",
  ];

  if (verdict.rootCause === "MEMBERSHIP_GAP" && verdict.membershipStatus === "NOT_MEMBER") {
    hints.push(
      `User ${userEmail} is not a member of this team and has no pending invitation. Add them to the team to resolve the lockout.`,
    );
  }
  if (verdict.rootCause === "MEMBERSHIP_GAP" && verdict.membershipStatus === "INVITED") {
    hints.push(
      `User ${userEmail} has a pending invitation but has not accepted it yet. Ask them to accept the invitation before retrying SSO login.`,
    );
  }
  if (verdict.rootCause === "SAML_MISCONFIGURATION") {
    hints.push(
      "User is a team member but SAML connection is not active. Review the SAML configuration in team security settings and verify the IdP certificate and ACS URL.",
    );
  }
  if (verdict.rootCause === "IDP_ESCALATION_REQUIRED") {
    hints.push(
      "Team membership and SAML configuration appear valid. Escalate to the IdP administrator to verify user provisioning, group assignments, and attribute mappings.",
    );
  }
  if (verdict.rootCause === "SSO_NOT_ENFORCED") {
    hints.push(
      "SSO is not enforced on this team. If the user is locked out, check their individual account settings or initiate a password reset flow.",
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return hints;
}

// ─── Handler ──────────────────────────────────────────────────────

export const ssoLockoutDiagnosisHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<VercelClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as SsoLockoutDiagnosisParams;
  validateRequiredString(params.team_id, "team_id");
  validateRequiredString(params.user_email, "user_email");

  // Step 1: Fetch team (CRITICAL — sequential)
  const team = await fetchTeam(ctx, params.team_id);
  if (!team?.id) {
    throw noDataError("Team", `team_id ${params.team_id}`);
  }

  // Step 2: Fetch members and invites in parallel (c2 CRITICAL, c3 ENRICHMENT)
  const [membersResult, invitesResult] = await Promise.allSettled([
    fetchMembers(ctx, { teamId: team.id, userEmail: params.user_email, limit: params.member_limit }),
    fetchInvites(ctx, team.id),
  ]);

  if (membersResult.status === "rejected") {
    throw membersResult.reason as Error;
  }

  const membersData = membersResult.value;
  const invitesData =
    invitesResult.status === "fulfilled" ? invitesResult.value : { invitations: [] };
  const degraded: string[] = [];
  if (invitesResult.status === "rejected") degraded.push("Invitations");

  // Step 3: Transform
  const teamSaml: TeamSamlConfig = team.saml ?? { enforced: false, connection: null };
  const userMembership = filterMemberByEmail(membersData.members, params.user_email);
  const pendingInvite = filterInviteByEmail(invitesData.invitations, params.user_email);
  const verdict = computeLockoutVerdict(teamSaml, userMembership, pendingInvite);

  // Decode cursor → offset (for member page offset tracking)
  let pageOffset = 0;
  if (params.cursor) {
    try {
      const decoded = JSON.parse(Buffer.from(params.cursor, "base64").toString("utf-8")) as { offset?: number };
      pageOffset = typeof decoded.offset === "number" ? decoded.offset : 0;
    } catch { pageOffset = 0; }
  }

  // Step 4: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const content = buildOutput(team, teamSaml, verdict, params.user_email);
  const membersTotal = membersData.pagination?.count ?? 1;
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, membersTotal, 1, pageOffset);
  const nextOffset = pageOffset + (params.member_limit ?? 100);
  const finalPagination = membersData.pagination?.next != null
    ? { ...pagination, hasMore: true, nextCursor: Buffer.from(JSON.stringify({ offset: nextOffset })).toString("base64") }
    : pagination;

  // Step 5: Build hints
  const hints = buildHints(verdict, params.user_email, degraded);

  return { content: trimmed, hints, pagination: finalPagination };
};

void SsoLockoutDiagnosisInput;
