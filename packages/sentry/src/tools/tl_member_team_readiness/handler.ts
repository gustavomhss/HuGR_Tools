import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { MemberTeamReadinessInput } from "./schema.js";
import type { MemberTeamReadinessParams } from "./types.js";
import type {
  OrganizationResponse,
  MemberRecord,
  TeamResponse,
  TeamMemberRecord,
  MemberStatus,
  ReadinessVerdict,
  ReadinessReport,
} from "./types.js";
import { formatCSV } from "../../adapter/sentry-output.js";
import { enforceTokenBudget, getTokenBudget } from "../../adapter/sentry-output.js";
import { noDataError, validateRequiredString } from "../../adapter/sentry-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchOrganization(
  ctx: ToolContext<SentryClient>,
  params: { organization_slug: string },
): Promise<OrganizationResponse> {
  return ctx.provider.get<OrganizationResponse>(
    `/organizations/${params.organization_slug}/`,
    {},
  );
}

async function fetchMembers(
  ctx: ToolContext<SentryClient>,
  params: { organization_slug: string; query?: string | null },
): Promise<MemberRecord[]> {
  const queryParams: Record<string, string> = {};
  if (params.query) queryParams["query"] = params.query;
  return ctx.provider.get<MemberRecord[]>(
    `/organizations/${params.organization_slug}/members/`,
    queryParams,
  );
}

async function fetchTeam(
  ctx: ToolContext<SentryClient>,
  params: { organization_slug: string; team_slug: string },
): Promise<TeamResponse> {
  return ctx.provider.get<TeamResponse>(
    `/teams/${params.organization_slug}/${params.team_slug}/`,
    {},
  );
}

async function fetchTeamMembers(
  ctx: ToolContext<SentryClient>,
  params: { organization_slug: string; team_slug: string },
): Promise<TeamMemberRecord[]> {
  return ctx.provider.get<TeamMemberRecord[]>(
    `/teams/${params.organization_slug}/${params.team_slug}/members/`,
    {},
  );
}

// ─── Compute / Derive helpers ────────────────────────────────────

function filterTargetMember(members: MemberRecord[], email: string): MemberRecord | null {
  const lower = email.toLowerCase();
  return members.find((m) => m.email.toLowerCase() === lower) ?? null;
}

function extractMemberStatus(target: MemberRecord): MemberStatus {
  return {
    id: target.id,
    email: target.email,
    role: target.role,
    pending: target.pending ?? false,
    dateCreated: target.dateCreated,
    teamRoles: Array.isArray(target.teamRoles) ? target.teamRoles : [],
  };
}

function computeIsAlreadyMember(
  teamMembers: TeamMemberRecord[] | null,
  memberStatus: MemberStatus,
  teamSlug: string,
  memberEmail: string,
): boolean {
  const lower = memberEmail.toLowerCase();
  if (teamMembers !== null && teamMembers.length > 0) {
    return teamMembers.some(
      (m) => m.id === memberStatus.id || m.email.toLowerCase() === lower,
    );
  }
  return memberStatus.teamRoles.some((tr) => (tr.teamSlug ?? tr.slug) === teamSlug);
}

function computeVerdict(
  memberStatus: MemberStatus,
  isAlreadyMember: boolean,
  teamSlug: string,
): ReadinessVerdict {
  const blockers: string[] = [];
  if (memberStatus.pending) {
    blockers.push("Member invite pending — invitation must be accepted before team assignment");
  }
  if (isAlreadyMember) {
    blockers.push(`Member is already assigned to team ${teamSlug} — no action required`);
  }
  const is_ready = blockers.length === 0;
  return { verdict: is_ready ? "GO" : "NO-GO", is_ready, blockers };
}

function buildReadinessReport(
  org: OrganizationResponse,
  team: TeamResponse,
  memberStatus: MemberStatus,
  verdict: ReadinessVerdict,
  isAlreadyMember: boolean,
): ReadinessReport {
  return {
    org_name: org.name,
    org_slug: org.slug,
    member_email: memberStatus.email,
    member_id: memberStatus.id,
    member_role: memberStatus.role,
    member_pending: memberStatus.pending,
    member_team_count: memberStatus.teamRoles.length,
    existing_team_slugs: memberStatus.teamRoles.map((tr) => (tr.teamSlug ?? tr.slug) ?? ""),
    target_team_name: team.name,
    target_team_slug: team.slug,
    target_team_member_count: team.memberCount,
    is_already_member: isAlreadyMember,
    verdict: verdict.verdict,
    is_ready: verdict.is_ready,
    blockers: verdict.blockers,
  };
}

function formatReport(
  report: ReadinessReport,
  memberStatus: MemberStatus,
  contextLine: string,
): string {
  const verdictSection = [
    "## Readiness Verdict",
    `Verdict: ${report.verdict}`,
    `Ready: ${String(report.is_ready)}`,
    `Blockers: ${report.blockers.length}`,
  ].join("\n");

  const headers = ["Email", "Org Role", "Pending", "Current Teams"];
  const rows: Record<string, string>[] = [{
    "Email": memberStatus.email,
    "Org Role": memberStatus.role,
    "Pending": String(memberStatus.pending),
    "Current Teams": report.existing_team_slugs.join(", ") || "none",
  }];
  const memberTable = `## Member Profile\n${formatCSV(headers, rows)}`;

  const teamSection = [
    "## Target Team Details",
    `Team: ${report.target_team_name}`,
    `Slug: ${report.target_team_slug}`,
    `Members: ${report.target_team_member_count}`,
  ].join("\n");

  const blockersSection = report.blockers.length > 0
    ? `## Blockers\n${report.blockers.map((b) => `- ${b}`).join("\n")}`
    : "## Blockers\nNone";

  return [contextLine, verdictSection, memberTable, teamSection, blockersSection].join("\n\n");
}

// ─── Handler ─────────────────────────────────────────────────────

export const memberTeamReadinessHandler = async (
  rawParams: MemberTeamReadinessParams,
  ctx: ToolContext<SentryClient>,
): Promise<ToolResult & { pagination?: unknown }> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "organization_slug");
  validateRequiredString(p, "team_slug");
  validateRequiredString(p, "member_email");
  const params = rawParams as unknown as MemberTeamReadinessParams;

  // Step 1: c1 — org (CRITICAL, sequential)
  const org = await fetchOrganization(ctx, params);

  // Step 2: c2, c3, c4 — parallel
  const [r2, r3, r4] = await Promise.allSettled([
    fetchMembers(ctx, params),
    fetchTeam(ctx, params),
    fetchTeamMembers(ctx, params),
  ]);

  if (r2.status === "rejected") throw r2.reason as Error;
  if (r3.status === "rejected") throw r3.reason as Error;

  const rawMembers = r2.value;
  const team = r3.value;
  const degraded: string[] = [];
  const teamMembers = r4.status === "fulfilled" ? r4.value : null;
  if (r4.status === "rejected") degraded.push("TeamMembers");

  // t1: filter target member
  const targetMember = filterTargetMember(rawMembers, params.member_email);
  if (!targetMember) {
    throw noDataError(
      "Member",
      `No member found with email ${params.member_email} in organization ${params.organization_slug}`,
    );
  }

  // t2: extract member_status
  const memberStatus = extractMemberStatus(targetMember);

  // t3: compute is_already_member
  const isAlreadyMember = computeIsAlreadyMember(
    teamMembers, memberStatus, params.team_slug, params.member_email,
  );

  // t4: compute readiness_verdict
  const verdict = computeVerdict(memberStatus, isAlreadyMember, params.team_slug);

  // t5: build readiness_report
  const readinessReport = buildReadinessReport(org, team, memberStatus, verdict, isAlreadyMember);

  // Format output
  const budget = getTokenBudget("concise", ctx.env);
  const contextLine = `Readiness check: ${params.member_email} → team/${params.team_slug} in org/${params.organization_slug}`;
  const content = formatReport(readinessReport, memberStatus, contextLine);
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

  // Hints
  const hints: string[] = [
    "Member.pending = true means the invitation email has not been accepted; team assignment is blocked until the member accepts",
    "teamRoles array reflects the member's current team assignments; an empty array means the member has no team memberships yet",
    "Team.isMember on the Team GET_ONE response reflects the requesting API token holder's membership — do not use it to determine the target member's readiness",
  ];
  if (readinessReport.member_pending) {
    hints.push(`Member ${params.member_email} has not accepted their invitation — re-send the invite or wait before assigning to team ${params.team_slug}`);
  }
  if (readinessReport.is_already_member) {
    hints.push(`Member ${params.member_email} is already on team ${params.team_slug} — no provisioning action is needed`);
  }
  if (readinessReport.member_team_count === 0) {
    hints.push(`Member ${params.member_email} has no existing team assignments — this will be their first team membership`);
  }
  if (readinessReport.target_team_member_count > 50) {
    hints.push(`Team ${params.team_slug} currently has ${readinessReport.target_team_member_count} members — confirm this is the intended target team before adding`);
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};

void MemberTeamReadinessInput;
