import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { ScimProvisioningHealthInput } from "./schema.js";
import type { ScimProvisioningHealthParams } from "./types.js";
import type {
  ScimUserNormalized,
  NativeMemberNormalized,
  NativeTeamNormalized,
  UserCorrelation,
  InactiveMismatch,
  GroupDrift,
  HealthSummary,
  ScimListResponse,
  ScimGroupResponse,
} from "./types.js";
import { formatCSV } from "../../adapter/sentry-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/sentry-output.js";
import { noDataError, validateRequiredString } from "../../adapter/sentry-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchScimUsers(
  ctx: ToolContext<SentryClient>,
  params: { organization_slug: string; target_email?: string },
): Promise<ScimListResponse> {
  const queryParams: Record<string, string> = {};
  if (params.target_email) {
    queryParams["filter"] = `userName eq "${params.target_email}"`;
  }
  return ctx.provider.get<ScimListResponse>(
    `/organizations/${params.organization_slug}/scim/v2/Users`,
    queryParams,
  );
}

async function fetchMembers(
  ctx: ToolContext<SentryClient>,
  params: { organization_slug: string },
): Promise<Array<{ id: string; email: string; role: string; pending: boolean; dateCreated: string; teamRoles: Array<{ teamSlug: string; role: string }> }>> {
  return ctx.provider.get(
    `/organizations/${params.organization_slug}/members/`,
    {},
  );
}

async function fetchTeams(
  ctx: ToolContext<SentryClient>,
  params: { organization_slug: string },
): Promise<Array<{ id: string; slug: string; name: string; memberCount: number; isMember: boolean; dateCreated: string }>> {
  return ctx.provider.get(
    `/organizations/${params.organization_slug}/teams/`,
    {},
  );
}

async function fetchScimGroup(
  ctx: ToolContext<SentryClient>,
  params: { organization_slug: string; team_slug: string },
): Promise<ScimGroupResponse> {
  return ctx.provider.get<ScimGroupResponse>(
    `/organizations/${params.organization_slug}/scim/v2/Groups/${params.team_slug}`,
    {},
  );
}

// ─── Extract helpers ──────────────────────────────────────────────

interface ScimUserRaw {
  id: string;
  userName: string;
  active: boolean;
  email: string | null;
  displayName: string;
  created: string | null;
}

function extractScimUsers(response: ScimListResponse): ScimUserNormalized[] {
  const resources = response.Resources ?? [];
  return resources
    .map((item): ScimUserRaw => {
      const primaryEmail = item.emails?.find((e) => e.primary === true)?.value
        ?? item.emails?.[0]?.value
        ?? null;
      const email = primaryEmail?.toLowerCase() ?? null;
      const givenName = item.name?.givenName ?? "";
      const familyName = item.name?.familyName ?? "";
      const displayName = `${givenName} ${familyName}`.trim();
      return { id: item.id, userName: item.userName, active: item.active, email, displayName, created: item.meta?.created ?? null };
    })
    .filter((u): u is ScimUserRaw & { email: string } => u.email !== null) as ScimUserNormalized[];
}

function extractNativeMembers(raw: Array<{ id: string; email: string; role: string; pending: boolean; dateCreated: string; teamRoles: Array<{ teamSlug: string; role: string }> }>): NativeMemberNormalized[] {
  return raw
    .map((member) => ({
      id: member.id,
      email: member.email?.toLowerCase() ?? null,
      role: member.role,
      pending: member.pending,
      dateCreated: member.dateCreated,
      teamSlugs: (member.teamRoles ?? []).map((tr) => tr.teamSlug),
    }))
    .filter((m): m is NativeMemberNormalized & { email: string } => m.email !== null);
}

function extractNativeTeams(raw: Array<{ id: string; slug: string; name: string; memberCount: number }>): NativeTeamNormalized[] {
  return raw.map((team) => ({ id: team.id, slug: team.slug, name: team.name, memberCount: team.memberCount }));
}

// ─── Compute helpers ──────────────────────────────────────────────

function computeUserCorrelation(
  scimUsers: ScimUserNormalized[],
  nativeMembers: NativeMemberNormalized[],
  targetEmail: string | null,
): UserCorrelation {
  const memberByEmail = new Map(nativeMembers.map((m) => [m.email, m]));
  const scimByEmail = new Map(scimUsers.map((u) => [u.email, u]));

  let matched = scimUsers
    .filter((u) => memberByEmail.has(u.email))
    .map((u) => ({ scim_user: u, native_member: memberByEmail.get(u.email)! }));
  let orphaned = scimUsers.filter((u) => !memberByEmail.has(u.email));
  let shadow = nativeMembers.filter((m) => !scimByEmail.has(m.email));

  if (targetEmail !== null) {
    const te = targetEmail.toLowerCase();
    matched = matched.filter((p) => p.scim_user.email === te);
    orphaned = orphaned.filter((u) => u.email === te);
    shadow = shadow.filter((m) => m.email === te);
  }

  return { matched_users: matched, orphaned_scim: orphaned, shadow_members: shadow };
}

function computeInactiveMismatches(correlation: UserCorrelation): InactiveMismatch[] {
  return correlation.matched_users
    .filter((p) => p.scim_user.active === false && p.native_member.pending === false)
    .map((p) => ({
      email: p.scim_user.email,
      scim_id: p.scim_user.id,
      member_id: p.native_member.id,
      member_role: p.native_member.role,
    }));
}

function computeGroupDrift(
  scimGroup: ScimGroupResponse | null,
  nativeMembers: NativeMemberNormalized[],
  nativeTeamsBySlug: Map<string, NativeTeamNormalized>,
  teamSlug: string,
): GroupDrift | null {
  if (scimGroup === null) return null;

  const scimGroupEmails = scimGroup.members
    .map((m) => m.display?.toLowerCase())
    .filter((e): e is string => e != null && e.includes("@"));

  const nativeTeamMembers = nativeMembers.filter((m) => m.teamSlugs.includes(teamSlug));
  const nativeTeamEmails = nativeTeamMembers.map((m) => m.email);

  const nativeMemberCount = nativeTeamsBySlug.get(teamSlug)?.memberCount ?? nativeTeamMembers.length;
  const scimMemberCount = scimGroup.members.length;

  return {
    group_name: scimGroup.displayName,
    scim_member_count: scimMemberCount,
    native_member_count: nativeMemberCount,
    in_scim_not_native: scimGroupEmails.filter((e) => !nativeTeamEmails.includes(e)),
    in_native_not_scim: nativeTeamEmails.filter((e) => !scimGroupEmails.includes(e)),
  };
}

function computeHealthSummary(
  scimUsers: ScimUserNormalized[],
  nativeMembers: NativeMemberNormalized[],
  correlation: UserCorrelation,
  inactiveMismatches: InactiveMismatch[],
  groupDrift: GroupDrift | null,
): HealthSummary {
  const groupDriftDetected = groupDrift !== null
    && (groupDrift.in_scim_not_native.length > 0 || groupDrift.in_native_not_scim.length > 0);
  const hasIssues = correlation.orphaned_scim.length > 0
    || correlation.shadow_members.length > 0
    || inactiveMismatches.length > 0
    || groupDriftDetected;
  return {
    total_scim: scimUsers.length,
    total_native_members: nativeMembers.length,
    matched_count: correlation.matched_users.length,
    orphaned_scim_count: correlation.orphaned_scim.length,
    shadow_member_count: correlation.shadow_members.length,
    inactive_mismatch_count: inactiveMismatches.length,
    group_drift_detected: groupDriftDetected,
    has_issues: hasIssues,
  };
}

// ─── Format helpers ───────────────────────────────────────────────

function formatOrphanedTable(orphaned: ScimUserNormalized[], maxResults: number): string {
  if (orphaned.length === 0) return "Orphaned SCIM Users: none";
  const shown = orphaned.slice(0, maxResults);
  const headers = ["Email", "SCIM ID", "SCIM Active", "Created"];
  const rows: Record<string, string>[] = shown.map((u) => ({
    "Email": u.email,
    "SCIM ID": u.id,
    "SCIM Active": String(u.active),
    "Created": u.created ?? "",
  }));
  return `Orphaned SCIM Users (${shown.length}/${orphaned.length})\n${formatCSV(headers, rows)}`;
}

function formatShadowTable(shadow: NativeMemberNormalized[], maxResults: number): string {
  if (shadow.length === 0) return "Shadow Members: none";
  const shown = shadow.slice(0, maxResults);
  const headers = ["Email", "Member ID", "Role", "Pending", "Date Created"];
  const rows: Record<string, string>[] = shown.map((m) => ({
    "Email": m.email,
    "Member ID": m.id,
    "Role": m.role,
    "Pending": String(m.pending),
    "Date Created": m.dateCreated,
  }));
  return `Shadow Members (Not SCIM-Provisioned) (${shown.length}/${shadow.length})\n${formatCSV(headers, rows)}`;
}

function formatInactiveTable(mismatches: InactiveMismatch[], maxResults: number): string {
  if (mismatches.length === 0) return "Inactive SCIM / Active Member Mismatches: none";
  const shown = mismatches.slice(0, maxResults);
  const headers = ["Email", "SCIM ID", "SCIM Active", "Member ID", "Member Role"];
  const rows: Record<string, string>[] = shown.map((m) => ({
    "Email": m.email,
    "SCIM ID": m.scim_id,
    "SCIM Active": "false",
    "Member ID": m.member_id,
    "Member Role": m.member_role,
  }));
  return `Inactive SCIM / Active Member Mismatches (${shown.length}/${mismatches.length})\n${formatCSV(headers, rows)}`;
}

function formatGroupDriftTable(drift: GroupDrift | null): string {
  if (drift === null) return "";
  const allEmails = new Set([...drift.in_scim_not_native, ...drift.in_native_not_scim]);
  if (allEmails.size === 0) return `Group Membership Drift (${drift.group_name}): none`;
  const headers = ["Email", "In SCIM Group", "In Sentry Team", "Drift Direction"];
  const rows: Record<string, string>[] = [];
  for (const email of drift.in_scim_not_native) {
    rows.push({ "Email": email, "In SCIM Group": "yes", "In Sentry Team": "no", "Drift Direction": "SCIM-only" });
  }
  for (const email of drift.in_native_not_scim) {
    rows.push({ "Email": email, "In SCIM Group": "no", "In Sentry Team": "yes", "Drift Direction": "Native-only" });
  }
  return `Group Membership Drift (${drift.group_name})\n${formatCSV(headers, rows)}`;
}

// ─── Handler ──────────────────────────────────────────────────────

export const scimProvisioningHealthHandler = async (
  rawParams: ScimProvisioningHealthParams,
  ctx: ToolContext<SentryClient>,
): Promise<ToolResult & { pagination?: unknown }> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "organization_slug");
  const params = rawParams as unknown as ScimProvisioningHealthParams;

  // Step 1: Fetch — c1, c2, c3 in parallel; c4 conditional
  const [r1, r2, r3] = await Promise.allSettled([
    fetchScimUsers(ctx, params),
    fetchMembers(ctx, params),
    fetchTeams(ctx, params),
  ]);

  const degraded: string[] = [];

  // SCIM endpoints return 403 when org lacks Business/Enterprise plan with SAML2 SSO
  if (r1.status === "rejected") {
    const errMsg = r1.reason instanceof Error ? r1.reason.message : String(r1.reason);
    if (errMsg.includes("403") || errMsg.includes("Forbidden") || errMsg.includes("SCIM")) {
      return {
        content: [
          `SCIM provisioning health check for organization "${params.organization_slug}"`,
          "",
          "Status: NOT AVAILABLE",
          "",
          "SCIM (System for Cross-domain Identity Management) is not available on your current Sentry plan.",
          "",
          "Requirements:",
          "- Sentry Business or Enterprise plan",
          "- SAML2 SSO configured and enabled for the organization",
          "- SCIM provisioning enabled in SSO settings",
          "",
          "Learn more: https://docs.sentry.io/organization/authentication/sso/",
        ].join("\n"),
        hints: [
          "SCIM requires a Sentry Business or Enterprise plan",
          "SAML2 SSO must be configured before SCIM provisioning can be enabled",
          "SCIM enables automated user provisioning and deprovisioning from your Identity Provider (Okta, Azure AD, OneLogin, etc.)",
          "Without SCIM, user management must be done manually in Sentry organization settings",
        ],
      };
    }
    throw r1.reason as Error;
  }
  if (r2.status === "rejected") throw r2.reason as Error;
  if (r3.status === "rejected") degraded.push("Teams");

  const scimListResponse = r1.value;
  const rawMembers = r2.value;
  const rawTeams = r3.status === "fulfilled" ? r3.value : [];

  // Step 2: Extract
  const scimUsers = extractScimUsers(scimListResponse);
  const nativeMembers = extractNativeMembers(rawMembers);
  const nativeTeams = extractNativeTeams(rawTeams);
  const nativeTeamsBySlug = new Map(nativeTeams.map((t) => [t.slug, t]));

  if (scimUsers.length === 0 && nativeMembers.length === 0) {
    throw noDataError("ScimUser", params.organization_slug);
  }

  // c4: conditional on team_slug and c3 success
  let scimGroupResponse: ScimGroupResponse | null = null;
  if (params.team_slug && r3.status === "fulfilled") {
    try {
      scimGroupResponse = await fetchScimGroup(ctx, { organization_slug: params.organization_slug, team_slug: params.team_slug });
    } catch {
      degraded.push("ScimGroup");
    }
  }

  // Step 3: Transform
  const targetEmail = params.target_email ?? null;
  const correlation = computeUserCorrelation(scimUsers, nativeMembers, targetEmail);
  const inactiveMismatches = computeInactiveMismatches(correlation);
  const groupDrift = params.team_slug
    ? computeGroupDrift(scimGroupResponse, nativeMembers, nativeTeamsBySlug, params.team_slug)
    : null;
  const summary = computeHealthSummary(scimUsers, nativeMembers, correlation, inactiveMismatches, groupDrift);

  // Step 4: Format
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");

  const contextLine = `SCIM provisioning health for ${params.organization_slug}: ${summary.total_scim} SCIM users, ${summary.total_native_members} Sentry members, ${summary.matched_count} matched, ${summary.orphaned_scim_count} orphaned SCIM, ${summary.shadow_member_count} shadow members, ${summary.inactive_mismatch_count} inactive mismatches`;

  const kvLines = [
    `Total SCIM Users: ${summary.total_scim}`,
    `Total Sentry Members: ${summary.total_native_members}`,
    `Matched: ${summary.matched_count}`,
    `Orphaned SCIM: ${summary.orphaned_scim_count}`,
    `Shadow Members: ${summary.shadow_member_count}`,
    `Inactive Mismatches: ${summary.inactive_mismatch_count}`,
    `Group Drift Detected: ${String(summary.group_drift_detected)}`,
    `Has Issues: ${String(summary.has_issues)}`,
  ].join("\n");

  const orphanedSection = formatOrphanedTable(correlation.orphaned_scim, maxResults);
  const shadowSection = formatShadowTable(correlation.shadow_members, maxResults);
  const inactiveSection = formatInactiveTable(inactiveMismatches, maxResults);
  const driftSection = formatGroupDriftTable(groupDrift);

  const sections = [
    `SCIM Provisioning Health Summary\n${kvLines}`,
    orphanedSection,
    shadowSection,
    inactiveSection,
    ...(driftSection ? [driftSection] : []),
  ];

  const totalItems = Math.max(
    correlation.orphaned_scim.length,
    correlation.shadow_members.length,
    inactiveMismatches.length,
    1,
  );
  const content = `${contextLine}\n\n${sections.join("\n\n")}`;

  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, totalItems, totalItems, 0);

  // Step 5: Hints
  const hints: string[] = [
    "SCIM v2 Users are matched to native Sentry Members via email (case-insensitive). There is no shared numeric identifier between the SCIM layer and the native Member layer.",
    "Orphaned SCIM users: exist in the IdP-provisioned SCIM layer but have no corresponding native Sentry Member — may indicate a failed provisioning event or a member removed outside SCIM.",
    "Shadow members: exist as native Sentry Members but have no SCIM record — provisioned manually or via direct invite, not through the IdP, and are outside IdP governance.",
    "SCIM active=false indicates the IdP has deactivated the user. If a corresponding Sentry Member still exists and is not pending, offboarding is incomplete and the user retains Sentry access.",
    "SCIM Groups map 1:1 to Sentry Teams via team slug. Group membership drift means the IdP group and the native Sentry team roster have diverged.",
  ];

  if (summary.orphaned_scim_count > 0) {
    hints.push(`${summary.orphaned_scim_count} SCIM user(s) have no matching Sentry Member. Verify these users in the IdP and confirm whether provisioning failed or their Sentry accounts were deleted outside the SCIM workflow.`);
  }
  if (summary.shadow_member_count > 0) {
    hints.push(`${summary.shadow_member_count} Sentry Member(s) were not provisioned via SCIM. These accounts were created manually or via direct invite and are outside IdP governance.`);
  }
  if (summary.inactive_mismatch_count > 0) {
    hints.push(`${summary.inactive_mismatch_count} user(s) have SCIM active=false but still have an active (non-pending) Sentry Member record. Offboarding is incomplete — these accounts retain Sentry access despite being deactivated in the IdP.`);
  }
  if (summary.group_drift_detected && params.team_slug) {
    hints.push(`Group membership drift detected for team ${params.team_slug}. The SCIM group and the native Sentry team have diverged. Review the Group Membership Drift section to identify which users need to be added or removed to restore consistency.`);
  }
  if (!summary.has_issues) {
    hints.push("No provisioning drift detected. The SCIM layer and the native Sentry layer are fully synchronized.");
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};

void ScimProvisioningHealthInput;
