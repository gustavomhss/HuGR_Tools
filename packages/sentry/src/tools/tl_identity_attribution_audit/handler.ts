import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { IdentityAttributionAuditInput } from "./schema.js";
import { validateRequiredString } from "../../adapter/sentry-errors.js";
import type { IdentityAttributionAuditParams } from "./types.js";
import type {
  MemberRecord,
  IntegrationRecord,
  CoverageDelta,
  OffboardingCandidate,
  ReauthCandidate,
  RepairTargets,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/sentry-output.js";
import { noDataError } from "../../adapter/sentry-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchMembers(
  ctx: ToolContext<SentryClient>,
  organizationSlug: string,
): Promise<MemberRecord[]> {
  return ctx.provider.get<MemberRecord[]>(
    `/organizations/${organizationSlug}/members/`,
  );
}

async function fetchIntegrations(
  ctx: ToolContext<SentryClient>,
  organizationSlug: string,
  providerKey?: string,
): Promise<IntegrationRecord[]> {
  const queryParams: Record<string, string> = {};
  if (providerKey) queryParams["provider_key"] = providerKey;
  return ctx.provider.get<IntegrationRecord[]>(
    `/organizations/${organizationSlug}/integrations/`,
    queryParams,
  );
}

async function fetchIntegrationDetail(
  ctx: ToolContext<SentryClient>,
  organizationSlug: string,
  integrationId: string,
): Promise<IntegrationRecord | null> {
  try {
    return await ctx.provider.get<IntegrationRecord>(
      `/organizations/${organizationSlug}/integrations/${integrationId}/`,
    );
  } catch {
    return null;
  }
}

// ─── Derive / Compute helpers ─────────────────────────────────────

function deriveAuthStatus(status: string): string {
  return status === "active" ? "healthy" : "broken";
}

function buildEnrichedIntegrations(
  integrations: IntegrationRecord[],
  detail: IntegrationRecord | null,
): IntegrationRecord[] {
  if (detail === null) return integrations;
  return integrations.map(i =>
    i.id === detail.id
      ? { ...detail, authStatus: deriveAuthStatus(detail.status) }
      : i,
  );
}

function computeCoverageDelta(
  members: MemberRecord[],
  integrations: IntegrationRecord[],
): CoverageDelta {
  return {
    totalMembers: members.length,
    activeMembers: members.filter(m => !m.pending).length,
    pendingMembers: members.filter(m => m.pending).length,
    totalIntegrations: integrations.length,
    healthyIntegrations: integrations.filter(i => i.authStatus === "healthy").length,
    brokenIntegrations: integrations.filter(i => i.authStatus === "broken").length,
  };
}

function buildRepairTargets(
  members: MemberRecord[],
  integrations: IntegrationRecord[],
): RepairTargets {
  const offboardingCandidates: OffboardingCandidate[] = members
    .filter(m => m.pending)
    .map(m => ({ id: m.id, email: m.email, role: m.role, pending: m.pending, dateCreated: m.dateCreated }))
    .sort((a, b) => new Date(a.dateCreated).getTime() - new Date(b.dateCreated).getTime());
  const reauthCandidates: ReauthCandidate[] = integrations
    .filter(i => i.authStatus === "broken")
    .map(i => ({ id: i.id, name: i.name, providerSlug: i.provider.slug, status: i.status, dateCreated: i.dateCreated }))
    .sort((a, b) => new Date(a.dateCreated).getTime() - new Date(b.dateCreated).getTime());
  return { offboardingCandidates, reauthCandidates };
}

function buildOutputContent(
  slug: string,
  delta: CoverageDelta,
  reauthShown: ReauthCandidate[],
  offboardingShown: OffboardingCandidate[],
): string {
  const contextLine =
    `Identity attribution audit for ${slug}: ${delta.totalMembers} members, ` +
    `${delta.totalIntegrations} integrations, ${delta.brokenIntegrations} re-auth issue(s)`;
  const kvLines = [
    `Total Members: ${delta.totalMembers}`,
    `Active Members: ${delta.activeMembers}`,
    `Pending Members: ${delta.pendingMembers}`,
    `Total Integrations: ${delta.totalIntegrations}`,
    `Healthy Integrations: ${delta.healthyIntegrations}`,
    `Broken Integrations: ${delta.brokenIntegrations}`,
  ].join("\n");
  const reauthHeaders = ["Integration ID", "Name", "Provider", "Status", "Date Created"];
  const reauthRows: Record<string, string>[] = reauthShown.map(i => ({
    "Integration ID": i.id,
    "Name": i.name,
    "Provider": i.providerSlug,
    "Status": i.status,
    "Date Created": i.dateCreated,
  }));
  const offboardingHeaders = ["Member ID", "Email", "Role", "Pending", "Date Created"];
  const offboardingRows: Record<string, string>[] = offboardingShown.map(m => ({
    "Member ID": m.id,
    "Email": m.email,
    "Role": m.role,
    "Pending": String(m.pending),
    "Date Created": m.dateCreated,
  }));
  return [
    contextLine,
    "",
    "## Coverage Summary",
    kvLines,
    "",
    "## Re-auth Repair Targets",
    reauthShown.length > 0 ? formatCSV(reauthHeaders, reauthRows) : "(none)",
    "",
    "## Offboarding Candidates",
    offboardingShown.length > 0 ? formatCSV(offboardingHeaders, offboardingRows) : "(none)",
  ].join("\n");
}

// ─── Handler ──────────────────────────────────────────────────────

export const identityAttributionAuditHandler = async (
  rawParams: IdentityAttributionAuditParams,
  ctx: ToolContext<SentryClient>,
): Promise<ToolResult & { pagination?: unknown }> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "organization_slug");
  const params = rawParams as unknown as IdentityAttributionAuditParams;

  // Step 1: Fetch c1 (Members) and c2 (Integrations) in parallel
  const [membersResult, integrationsResult] = await Promise.allSettled([
    fetchMembers(ctx, params.organization_slug),
    fetchIntegrations(ctx, params.organization_slug, params.integration_provider),
  ]);

  if (membersResult.status === "rejected") throw membersResult.reason as Error;
  if (integrationsResult.status === "rejected") throw integrationsResult.reason as Error;

  const rawMembers = membersResult.value;
  const rawIntegrations = integrationsResult.value;

  // Step 2: Transform t1 — filter members
  let members = params.include_pending
    ? [...rawMembers]
    : rawMembers.filter(m => !m.pending);
  if (params.member_email) {
    members = members.filter(
      m => m.email.toLowerCase() === params.member_email!.toLowerCase(),
    );
  }
  members.sort((a, b) => new Date(b.dateCreated).getTime() - new Date(a.dateCreated).getTime());

  if (members.length === 0) throw noDataError("Member", "organization audit");

  // Step 3: Transform t2 — derive authStatus on integrations
  const integrationsT2: IntegrationRecord[] = rawIntegrations.map(i => ({
    ...i,
    authStatus: deriveAuthStatus(i.status),
  }));

  // Step 4: Conditionally fetch c3 for first broken integration (ENRICHMENT)
  const firstBroken = integrationsT2.find(i => i.authStatus === "broken");
  const detailedIntegration = firstBroken
    ? await fetchIntegrationDetail(ctx, params.organization_slug, firstBroken.id)
    : null;

  // Step 5: Transform t3 — enrich integrations with c3 data
  const enrichedIntegrations = buildEnrichedIntegrations(integrationsT2, detailedIntegration);

  // Step 6: Transform t4 — compute coverage delta
  const coverageDelta = computeCoverageDelta(members, enrichedIntegrations);

  // Step 7: Transform t5 — build repair targets
  const repairTargets = buildRepairTargets(members, enrichedIntegrations);

  // Step 8: Format output with token budget
  const budget = getTokenBudget("detailed", ctx.env);
  const maxResults = getMaxResults("detailed");
  const reauthShown = repairTargets.reauthCandidates.slice(0, maxResults);
  const offboardingShown = repairTargets.offboardingCandidates.slice(0, maxResults);
  const totalItems = repairTargets.reauthCandidates.length + repairTargets.offboardingCandidates.length;
  const shownItems = reauthShown.length + offboardingShown.length;

  const content = buildOutputContent(
    params.organization_slug,
    coverageDelta,
    reauthShown,
    offboardingShown,
  );
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, totalItems, shownItems, 0,
  );

  // Step 9: Hints
  const hints: string[] = [
    "ExternalUser records have no LIST endpoint in the Sentry API; this tool infers external identity coverage from Integration status and Member pending state",
    "Integration status 'active' indicates healthy authentication; any other status indicates expired or revoked credentials requiring re-auth",
    "Members with pending === true have not yet accepted their invitation and may retain stale external identity references",
  ];
  if (coverageDelta.brokenIntegrations > 0) {
    hints.push(
      `${coverageDelta.brokenIntegrations} integration(s) have non-active auth status and appear in the re-auth repair targets list`,
    );
  }
  if (coverageDelta.pendingMembers > 0) {
    hints.push(
      `${coverageDelta.pendingMembers} member(s) have pending invitation status — verify external identity cleanup is complete before completing offboarding`,
    );
  }
  if (coverageDelta.totalIntegrations === 0) {
    hints.push(
      "No integrations are configured for this organization — ExternalUser identity coverage cannot be assessed",
    );
  }

  return { content: trimmed, hints, pagination };
};

void IdentityAttributionAuditInput;
