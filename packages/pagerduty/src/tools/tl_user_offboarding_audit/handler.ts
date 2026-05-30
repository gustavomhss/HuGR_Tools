// ─── Imports ─────────────────────────────────────────────────────

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { UserOffboardingAuditInput } from "./schema.js";
import type {
  UserOffboardingAuditParams,
  UserRecord,
  SessionRecord,
  OAuthDelegationRecord,
  TeamRecord,
  LicenseAllocationRecord,
  VerificationResult,
  AuditReport,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/pagerduty-output.js";
import { noDataError, validateRequiredString } from "../../adapter/pagerduty-errors.js";

// ─── Response envelope types ──────────────────────────────────────

interface UsersListEnvelope {
  users: UserRecord[];
  more: boolean;
  total: number;
}

interface UserDetailEnvelope {
  user: UserRecord;
}

interface SessionsEnvelope {
  user_sessions?: SessionRecord[];
  sessions?: SessionRecord[];
}

interface OAuthEnvelope {
  user_oauth_delegations?: OAuthDelegationRecord[];
  oauth_delegations?: OAuthDelegationRecord[];
}

interface TeamsEnvelope {
  teams: TeamRecord[];
  more: boolean;
  total: number;
}

interface LicenseEnvelope {
  license_allocations: LicenseAllocationRecord[];
  total: number;
}

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchUsers(
  ctx: ToolContext<PagerDutyClient>,
  params: { user_email: string },
): Promise<UserRecord[]> {
  const queryParams: Record<string, string> = {
    query: params.user_email,
    limit: "50",
  };
  const resp = await ctx.provider.get<UsersListEnvelope>("/users", queryParams);
  return resp.users ?? [];
}

async function fetchUserProfile(
  ctx: ToolContext<PagerDutyClient>,
  params: { userId: string },
): Promise<UserRecord> {
  const resp = await ctx.provider.get<UserDetailEnvelope>(`/users/${params.userId}`, {});
  return resp.user;
}

async function fetchSessions(
  ctx: ToolContext<PagerDutyClient>,
  params: { userId: string },
): Promise<SessionRecord[]> {
  const resp = await ctx.provider.get<SessionsEnvelope>(
    `/users/${params.userId}/sessions`,
    { limit: "100" },
  );
  return resp.user_sessions ?? resp.sessions ?? [];
}

async function fetchOAuthDelegations(
  ctx: ToolContext<PagerDutyClient>,
  params: { userId: string },
): Promise<OAuthDelegationRecord[]> {
  const resp = await ctx.provider.get<OAuthEnvelope>(
    `/users/${params.userId}/oauth_delegations`,
    { limit: "100" },
  );
  return resp.user_oauth_delegations ?? resp.oauth_delegations ?? [];
}

async function fetchTeams(
  ctx: ToolContext<PagerDutyClient>,
  params: { userId: string },
): Promise<TeamRecord[]> {
  const resp = await ctx.provider.get<TeamsEnvelope>(
    "/teams",
    { user_id: params.userId, limit: "100" },
  );
  return resp.teams ?? [];
}

async function fetchLicenseAllocations(
  ctx: ToolContext<PagerDutyClient>,
): Promise<LicenseAllocationRecord[]> {
  const resp = await ctx.provider.get<LicenseEnvelope>("/license_allocations", { limit: "200" });
  return resp.license_allocations ?? [];
}

async function fetchVerification(
  ctx: ToolContext<PagerDutyClient>,
  params: { userId: string },
): Promise<VerificationResult> {
  try {
    const resp = await ctx.provider.get<UserDetailEnvelope>(`/users/${params.userId}`, {});
    if (resp.user) {
      return { status: "ACTIVE", message: "Account still active — offboarding pending" };
    }
    return { status: "UNKNOWN", message: "Verification check unavailable" };
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes("404") || msg.toLowerCase().includes("not found")) {
      return { status: "DELETED", message: "Account confirmed deleted — offboarding complete" };
    }
    return { status: "UNKNOWN", message: "Verification check unavailable" };
  }
}

// ─── Compute helpers ─────────────────────────────────────────────

function computePendingActions(
  sessions: SessionRecord[],
  oauths: OAuthDelegationRecord[],
  teams: TeamRecord[],
  license: LicenseAllocationRecord | null,
  userId: string,
): string[] {
  const actions: string[] = [];
  if (sessions.length > 0) {
    actions.push(
      `Revoke ${sessions.length} active session(s) at DELETE /users/${userId}/sessions`,
    );
  }
  if (oauths.length > 0) {
    actions.push(
      `Remove ${oauths.length} OAuth delegation(s) at DELETE /users/${userId}/oauth_delegations/{delegation_id}`,
    );
  }
  if (teams.length > 0) {
    actions.push(
      `Reassign on-call responsibilities for ${teams.length} team(s) before deletion`,
    );
  }
  if (license !== null) {
    actions.push("Confirm license freed after account deletion");
  }
  return actions;
}

function computeAuditReport(
  userProfile: UserRecord,
  sessionsRaw: SessionRecord[],
  oauthsRaw: OAuthDelegationRecord[],
  teamsRaw: TeamRecord[],
  teamsRejected: boolean,
  licensesRaw: LicenseAllocationRecord[],
  verification: VerificationResult,
  userId: string,
): AuditReport {
  const sessions = [...sessionsRaw].sort((a, b) => b.created_at.localeCompare(a.created_at));
  const oauths = [...oauthsRaw].sort((a, b) => b.created_at.localeCompare(a.created_at));

  let userTeams: TeamRecord[];
  if (!teamsRejected && teamsRaw.length > 0) {
    userTeams = teamsRaw.filter((t) => userProfile.team_ids.includes(t.id));
  } else {
    userTeams = userProfile.team_ids.map((id) => ({
      id,
      name: "Unknown",
      description: "",
      default_role: "Unknown",
    }));
  }

  const license = licensesRaw.find((la) => la.user.id === userProfile.id) ?? null;
  const pendingActions = computePendingActions(sessions, oauths, userTeams, license, userId);

  return {
    profile: userProfile,
    sessions,
    session_count: sessions.length,
    oauth_delegations: oauths,
    oauth_count: oauths.length,
    teams: userTeams,
    team_count: userTeams.length,
    license,
    verification,
    pending_actions: pendingActions,
  };
}

// ─── Format helpers ───────────────────────────────────────────────

function formatKVProfile(profile: UserRecord): string {
  return [
    `Name: ${profile.name}`,
    `Email: ${profile.email}`,
    `Role: ${profile.role}`,
    `Time Zone: ${profile.time_zone}`,
    `Member Since: ${profile.created_at}`,
  ].join("\n");
}

function formatLicenseSection(license: LicenseAllocationRecord | null): string {
  if (!license) return "License: None";
  return `License: ${license.license.name}\nLicense ID: ${license.license.id}`;
}

function formatVerificationSection(verification: VerificationResult): string {
  return `Status: ${verification.status}\nMessage: ${verification.message}`;
}

function buildContent(report: AuditReport, userEmail: string, maxResults: number): string {
  const sessionRows: Record<string, string>[] = report.sessions.slice(0, maxResults).map((s) => ({
    "Session ID": s.id,
    "Type": s.type,
    "Created At": s.created_at,
  }));

  const oauthRows: Record<string, string>[] = report.oauth_delegations
    .slice(0, maxResults)
    .map((d) => ({
      "Delegation ID": d.id,
      "Description": d.description,
      "Client ID": d.client_id,
      "Created At": d.created_at,
    }));

  const teamRows: Record<string, string>[] = report.teams.slice(0, maxResults).map((t) => ({
    "Team Name": t.name,
    "Team ID": t.id,
    "Default Role": t.default_role,
  }));

  const contextLine =
    `Offboarding audit for ${userEmail} — ${report.session_count} active sessions, ` +
    `${report.team_count} team memberships, ${report.oauth_count} OAuth delegations`;

  const sections = [
    `## User Profile\n${formatKVProfile(report.profile)}`,
    `## Active Sessions\n${formatCSV(["Session ID", "Type", "Created At"], sessionRows)}`,
    `## OAuth Delegations\n${formatCSV(
      ["Delegation ID", "Description", "Client ID", "Created At"],
      oauthRows,
    )}`,
    `## Team Memberships\n${formatCSV(["Team Name", "Team ID", "Default Role"], teamRows)}`,
    `## License Assignment\n${formatLicenseSection(report.license)}`,
    `## Pending Offboarding Actions\n${
      report.pending_actions.length > 0
        ? report.pending_actions.map((a) => `- ${a}`).join("\n")
        : "- None"
    }`,
    `## Verification Status\n${formatVerificationSection(report.verification)}`,
  ];

  return `${contextLine}\n\n${sections.join("\n\n")}`;
}

function buildHints(report: AuditReport, userId: string, degraded: string[]): string[] {
  const hints: string[] = [
    "User role values: owner, admin, user, limited_user, observer, restricted_access",
    `Sessions at GET /users/${userId}/sessions must be manually revoked via DELETE /users/${userId}/sessions before or after account deletion`,
    `OAuth delegations at GET /users/${userId}/oauth_delegations must be individually revoked via DELETE /users/${userId}/oauth_delegations/{delegation_id} before account deletion`,
    "Deleting a PagerDuty user account automatically frees the associated license allocation — no separate license deallocation step is required",
  ];

  if (report.session_count > 0) {
    hints.push(
      `${report.session_count} active session(s) must be revoked at DELETE /users/${userId}/sessions before account deletion`,
    );
  }
  if (report.oauth_count > 0) {
    hints.push(
      `${report.oauth_count} OAuth delegation(s) require revocation at DELETE /users/${userId}/oauth_delegations/{delegation_id}`,
    );
  }
  if (report.team_count > 0) {
    hints.push(
      `User is a member of ${report.team_count} team(s) — verify on-call schedule responsibilities are reassigned before account deletion`,
    );
  }
  if (report.verification.status === "DELETED") {
    hints.push("Account confirmed deleted — license freed and all access vectors revoked");
  }
  if (report.verification.status === "ACTIVE") {
    hints.push(
      "Account still active — complete pending offboarding actions and run audit again to verify deletion",
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const userOffboardingAuditHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<PagerDutyClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as UserOffboardingAuditParams;
  validateRequiredString(params.user_email, "user_email");

  // Step 1: Sequential critical calls (c1 → c2)
  const users = await fetchUsers(ctx, { user_email: params.user_email });
  const departing = users.find(
    (u) => u.email.toLowerCase() === params.user_email.toLowerCase(),
  );
  if (!departing) {
    throw noDataError("User", `email ${params.user_email}`);
  }
  const userId = departing.id;
  const userProfile = await fetchUserProfile(ctx, { userId });

  // Step 2: Parallel enrichment calls (c3, c4, c5, c6, c7)
  const [rSess, rOAuth, rTeams, rLic, rVerif] = await Promise.allSettled([
    fetchSessions(ctx, { userId }),
    fetchOAuthDelegations(ctx, { userId }),
    fetchTeams(ctx, { userId }),
    fetchLicenseAllocations(ctx),
    fetchVerification(ctx, { userId }),
  ]);

  // Step 3: Extract with graceful degradation
  const degraded: string[] = [];

  const sessionsRaw: SessionRecord[] =
    rSess.status === "fulfilled" ? rSess.value : [];
  if (rSess.status === "rejected") degraded.push("Sessions");

  const oauthsRaw: OAuthDelegationRecord[] =
    rOAuth.status === "fulfilled" ? rOAuth.value : [];
  if (rOAuth.status === "rejected") degraded.push("OAuth");

  const teamsRaw: TeamRecord[] = rTeams.status === "fulfilled" ? rTeams.value : [];
  const teamsRejected = rTeams.status === "rejected";
  if (teamsRejected) degraded.push("Teams");

  const licensesRaw: LicenseAllocationRecord[] =
    rLic.status === "fulfilled" ? rLic.value : [];
  if (rLic.status === "rejected") degraded.push("Licenses");

  const verification: VerificationResult =
    rVerif.status === "fulfilled"
      ? rVerif.value
      : { status: "UNKNOWN", message: "Verification check unavailable" };

  // Step 4: Compute audit report (t3–t8)
  const report = computeAuditReport(
    userProfile,
    sessionsRaw,
    oauthsRaw,
    teamsRaw,
    teamsRejected,
    licensesRaw,
    verification,
    userId,
  );

  // Step 5: Format output and apply token budget
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = report.session_count + report.oauth_count + report.team_count;
  const shown =
    Math.min(report.session_count, maxResults) +
    Math.min(report.oauth_count, maxResults) +
    Math.min(report.team_count, maxResults);

  const content = buildContent(report, params.user_email, maxResults);
  const { content: trimmed, pagination } = enforceTokenBudget(
    content,
    budget,
    total,
    shown,
    0,
  );

  // Step 6: Hints
  const hints = buildHints(report, userId, degraded);

  return { content: trimmed, hints, pagination };
};

void UserOffboardingAuditInput;
