import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { MemberAccessProfileInput } from "./schema.js";
import type {
  MemberAccessProfileParams,
  OrganizationResponse,
  MemberListItem,
  MemberDetailResponse,
  TeamListItem,
  MemberDetail,
  EnrichedTeamMembership,
  RiskAssessment,
} from "./types.js";
import { formatCSV } from "../../adapter/sentry-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/sentry-output.js";
import { noDataError, validateRequiredString } from "../../adapter/sentry-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchOrganization(
  ctx: ToolContext<SentryClient>,
  params: MemberAccessProfileParams,
): Promise<OrganizationResponse> {
  return ctx.provider.get<OrganizationResponse>(
    `/organizations/${params.organization_slug}/`,
    {},
  );
}

async function fetchMembers(
  ctx: ToolContext<SentryClient>,
  params: MemberAccessProfileParams,
): Promise<MemberListItem[]> {
  return ctx.provider.get<MemberListItem[]>(
    `/organizations/${params.organization_slug}/members/`,
    { query: params.member_email },
  );
}

async function fetchMemberDetail(
  ctx: ToolContext<SentryClient>,
  params: MemberAccessProfileParams,
  memberId: string,
): Promise<MemberDetailResponse> {
  return ctx.provider.get<MemberDetailResponse>(
    `/organizations/${params.organization_slug}/members/${memberId}/`,
    {},
  );
}

async function fetchTeams(
  ctx: ToolContext<SentryClient>,
  params: MemberAccessProfileParams,
): Promise<TeamListItem[]> {
  return ctx.provider.get<TeamListItem[]>(
    `/organizations/${params.organization_slug}/teams/`,
    {},
  );
}

// ─── Handler ─────────────────────────────────────────────────────

export const memberAccessProfileHandler = async (
  rawParams: MemberAccessProfileParams,
  ctx: ToolContext<SentryClient>,
): Promise<ToolResult & { pagination?: unknown }> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "organization_slug");
  validateRequiredString(p, "member_email");
  const params = rawParams as unknown as MemberAccessProfileParams;

  // ── Step 1: Fetch ───────────────────────────────────────────
  // c1: CRITICAL — validate org exists
  await fetchOrganization(ctx, params);

  // c2 + c4 in parallel (c2 is CRITICAL, c4 is ENRICHMENT)
  const [membersResult, teamsResult] = await Promise.allSettled([
    fetchMembers(ctx, params),
    fetchTeams(ctx, params),
  ]);

  if (membersResult.status === "rejected") throw membersResult.reason as Error;

  const members = membersResult.value;
  const teams = teamsResult.status === "fulfilled" ? teamsResult.value : [];
  const degraded: string[] = [];
  if (teamsResult.status === "rejected") degraded.push("Team");

  // ── Step 2: Transform ───────────────────────────────────────
  // t1: FILTER — find member by email
  const matchedMember = members.find(
    (m) => m.email.toLowerCase() === params.member_email.toLowerCase(),
  );
  if (!matchedMember) {
    throw noDataError("Member", `email ${params.member_email} in ${params.organization_slug}`);
  }

  // c3: CRITICAL — fetch member detail using matched member_id
  const memberDetailRaw = await fetchMemberDetail(ctx, params, matchedMember.id);

  // t2: EXTRACT — flat member detail
  const memberDetail: MemberDetail = {
    id: memberDetailRaw.id,
    email: memberDetailRaw.email,
    role: memberDetailRaw.role,
    roleName: memberDetailRaw.roleName ?? memberDetailRaw.role,
    pending: memberDetailRaw.pending,
    expired: memberDetailRaw.expired ?? false,
    dateCreated: memberDetailRaw.dateCreated,
    teamRoles: memberDetailRaw.teamRoles ?? [],
    userName: memberDetailRaw.user?.name ?? null,
    userUsername: memberDetailRaw.user?.username ?? null,
    lastLogin: memberDetailRaw.user?.lastLogin ?? null,
    dateJoined: memberDetailRaw.user?.dateJoined ?? null,
  };

  // t3: JOIN — enrich team roles with team metadata
  const teamMap = new Map<string, { name: string; memberCount: number }>(
    teams.map((t) => [t.slug, { name: t.name, memberCount: t.memberCount }]),
  );
  const enrichedTeamMemberships: EnrichedTeamMembership[] = memberDetail.teamRoles.map((tr) => ({
    teamSlug: tr.teamSlug,
    teamName: teamMap.get(tr.teamSlug)?.name ?? null,
    teamRole: tr.role ?? "contributor",
    memberCount: teamMap.get(tr.teamSlug)?.memberCount ?? null,
  }));

  // t4: COMPUTE — risk assessment
  const scimRisk =
    memberDetail.pending === true ||
    memberDetail.role === "owner" ||
    memberDetail.expired === true;
  const teamCount = enrichedTeamMemberships.length;
  const actionDecisionBrief = scimRisk
    ? "HIGH — verify with IdP before modifying access"
    : memberDetail.role === "manager" || memberDetail.role === "admin"
    ? "MEDIUM — elevated org role, review team scope"
    : "LOW — standard member access profile";
  const accessSummary = `org:${memberDetail.role} | teams:${
    enrichedTeamMemberships.map((t) => t.teamSlug).join(", ") || "none"
  }`;
  const riskAssessment: RiskAssessment = { scimRisk, teamCount, actionDecisionBrief, accessSummary };

  // ── Step 3: Format output ───────────────────────────────────
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const contextLine = `Access profile for ${params.member_email} in ${params.organization_slug} — ${teamCount} teams, org role: ${memberDetail.role}`;

  // Member Identity (KV_PAIRS)
  const identityParts: string[] = [
    `## Member Identity`,
    `Email: ${memberDetail.email}`,
    `Role: ${memberDetail.roleName}`,
    `Status: ${memberDetail.pending ? "Pending" : memberDetail.expired ? "Expired" : "Active"}`,
    `Date Created: ${memberDetail.dateCreated}`,
  ];
  if (memberDetail.userName) identityParts.push(`Name: ${memberDetail.userName}`);
  if (memberDetail.userUsername) identityParts.push(`Username: ${memberDetail.userUsername}`);
  if (memberDetail.lastLogin) identityParts.push(`Last Login: ${memberDetail.lastLogin}`);
  if (memberDetail.dateJoined) identityParts.push(`Date Joined: ${memberDetail.dateJoined}`);
  const identitySection = identityParts.join("\n");

  // Team Memberships (TABLE)
  const shown = enrichedTeamMemberships.slice(0, maxResults);
  const headers = ["Team Name", "Slug", "Team Role", "Member Count"];
  const rows: Record<string, string>[] = shown.map((tm) => ({
    "Team Name": tm.teamName ?? "(unknown)",
    "Slug": tm.teamSlug,
    "Team Role": tm.teamRole,
    "Member Count": tm.memberCount !== null ? String(tm.memberCount) : "—",
  }));
  const teamTable = shown.length === 0 ? "(no team memberships)" : formatCSV(headers, rows);
  const teamSection = `## Team Memberships\n${teamTable}`;

  // Access Risk Assessment (KV_PAIRS)
  const riskSection = [
    `## Access Risk Assessment`,
    `SCIM Risk: ${riskAssessment.scimRisk ? "YES" : "NO"}`,
    `Team Count: ${riskAssessment.teamCount}`,
    `Decision: ${riskAssessment.actionDecisionBrief}`,
    `Access Summary: ${riskAssessment.accessSummary}`,
  ].join("\n");

  const content = [contextLine, identitySection, teamSection, riskSection].join("\n\n");
  const total = enrichedTeamMemberships.length;
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, total, shown.length, 0,
  );

  // ── Step 4: Hints ───────────────────────────────────────────
  const hints: string[] = [
    "Org role values (descending privilege): owner > manager > admin > member > billing",
    "SCIM sync risk flag indicates the member may be under IdP-managed provisioning — manual role changes may be overwritten on next sync cycle",
    "teamRoles in Member response lists per-team role overrides; absence of an override defaults the effective team role to 'contributor'",
  ];
  if (memberDetail.pending === true) {
    hints.push("Member has not accepted their invitation — account is not yet active in the organization");
  }
  if (memberDetail.role === "owner") {
    hints.push("Member holds Owner role — unrestricted access to all org resources including billing, SSO configuration, and API token management");
  }
  if (teamCount > 10) {
    hints.push(`${teamCount} team memberships detected — review each team's project scope to fully assess blast radius`);
  }
  if (scimRisk) {
    hints.push("SCIM sync risk detected — coordinate with IdP admin before modifying access to prevent provisioning drift");
  }
  if (memberDetail.expired === true) {
    hints.push("Member invitation has expired — access may be inactive but the membership record still exists in the org");
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};

void MemberAccessProfileInput;
