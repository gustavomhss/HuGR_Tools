import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import { AccessArchitectureLandscapeInput } from "./schema.js";
import type {
  AccessArchitectureLandscapeParams,
  AccessApplicationRaw,
  AccessPolicyRaw,
  AccessIdentityProviderRaw,
  SsoConnectorRaw,
  AccessOrganizationRaw,
  ZoneRaw,
  EnrichedApp,
  PolicyWithDuplicates,
  IdpWithCount,
  SummaryCounts,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";

void AccessArchitectureLandscapeInput;

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchApps(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<AccessApplicationRaw[]>> {
  return ctx.provider.get<AccessApplicationRaw[]>(`/accounts/${accountId}/access/apps`);
}

async function fetchPolicies(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<AccessPolicyRaw[]>> {
  return ctx.provider.get<AccessPolicyRaw[]>(`/accounts/${accountId}/access/policies`);
}

async function fetchIdps(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<AccessIdentityProviderRaw[]>> {
  return ctx.provider.get<AccessIdentityProviderRaw[]>(`/accounts/${accountId}/access/identity_providers`);
}

async function fetchSso(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<SsoConnectorRaw[]>> {
  return ctx.provider.get<SsoConnectorRaw[]>(`/accounts/${accountId}/sso_connectors`);
}

async function fetchOrg(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<AccessOrganizationRaw | null>> {
  return ctx.provider.get<AccessOrganizationRaw | null>(`/accounts/${accountId}/access/organizations`);
}

async function fetchZones(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<ZoneRaw[]>> {
  return ctx.provider.get<ZoneRaw[]>("/zones", { "account.id": accountId });
}

// ─── Compute helpers ──────────────────────────────────────────────

function buildZoneMap(zones: ZoneRaw[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const zone of zones) {
    map.set(zone.id, zone.name);
  }
  return map;
}

function enrichApps(
  apps: AccessApplicationRaw[],
  zoneMap: Map<string, string>,
  filterDomain?: string | null,
): EnrichedApp[] {
  const enriched: EnrichedApp[] = apps.map((app) => ({
    ...app,
    zone_name: app.zone_id ? (zoneMap.get(app.zone_id) ?? app.zone_id) : null,
  }));
  if (filterDomain) {
    return enriched.filter((app) =>
      app.domain.toLowerCase().includes(filterDomain.toLowerCase()),
    );
  }
  return enriched;
}

function computePolicyDuplicates(policies: AccessPolicyRaw[]): PolicyWithDuplicates[] {
  const sigMap = new Map<string, string[]>();
  const withSigs = policies.map((p) => {
    const sig = JSON.stringify({
      include: p.include.map((r) => JSON.stringify(r)).sort(),
      require: p.require.map((r) => JSON.stringify(r)).sort(),
    });
    return { policy: p, sig };
  });
  for (const { policy, sig } of withSigs) {
    const group = sigMap.get(sig) ?? [];
    group.push(policy.id);
    sigMap.set(sig, group);
  }
  return withSigs.map(({ policy, sig }) => {
    const group = sigMap.get(sig) ?? [];
    return {
      ...policy,
      duplicate_group_ids: group.filter((id) => id !== policy.id),
      is_duplicate_candidate: group.length > 1,
    };
  });
}

function computeIdpCounts(
  idps: AccessIdentityProviderRaw[],
  apps: EnrichedApp[],
): IdpWithCount[] {
  return idps.map((idp) => ({
    ...idp,
    app_count: apps.filter((app) => (app.allowed_idps ?? []).includes(idp.id)).length,
    scim_enabled: idp.scim_config?.enabled === true,
  }));
}

function deriveFilteredAppsByIdp(
  apps: EnrichedApp[],
  idps: AccessIdentityProviderRaw[],
  filterIdpName: string,
): EnrichedApp[] {
  const matchingIdpIds = idps
    .filter((idp) => idp.name.toLowerCase().includes(filterIdpName.toLowerCase()))
    .map((idp) => idp.id);
  return apps.filter((app) =>
    (app.allowed_idps ?? []).some((id) => matchingIdpIds.includes(id)),
  );
}

function computeSummaryCounts(
  apps: EnrichedApp[],
  policies: PolicyWithDuplicates[],
  idps: IdpWithCount[],
  sso: SsoConnectorRaw[],
  org: AccessOrganizationRaw | null,
): SummaryCounts {
  return {
    total_apps: apps.length,
    total_policies: policies.length,
    duplicate_policy_count: policies.filter((p) => p.is_duplicate_candidate).length,
    total_idps: idps.length,
    idps_with_zero_apps: idps.filter((idp) => idp.app_count === 0).length,
    total_sso_connectors: sso.length,
    org_name: org?.name ?? "Unknown",
    auth_domain: org?.auth_domain ?? "N/A",
  };
}

// ─── Format helpers ───────────────────────────────────────────────

function buildContextLine(
  accountId: string,
  counts: SummaryCounts,
  filterIdpName?: string | null,
): string {
  let line = `Zero Trust landscape for account ${accountId}: ${counts.total_apps} applications, ${counts.total_policies} reusable policies, ${counts.total_idps} identity providers, ${counts.total_sso_connectors} SSO connectors`;
  if (filterIdpName) {
    line += ` (filtered by IdP: ${filterIdpName})`;
  }
  return line;
}

function formatOrgSection(counts: SummaryCounts): string {
  return [
    "## Organization Overview",
    `Organization:    ${counts.org_name}`,
    `Auth Domain:     ${counts.auth_domain}`,
    `Total Apps:      ${counts.total_apps}`,
    `Total Policies:  ${counts.total_policies}`,
    `Total IdPs:      ${counts.total_idps}`,
    `SSO Connectors:  ${counts.total_sso_connectors}`,
  ].join("\n");
}

function formatAppsSection(
  apps: EnrichedApp[],
  maxResults: number,
  filterIdpName?: string | null,
): string {
  const shown = apps.slice(0, maxResults);
  const filterNote = filterIdpName ? ` — filtered by IdP: ${filterIdpName}` : "";
  const header = `## Access Applications (${shown.length} of ${apps.length})${filterNote}`;
  if (shown.length === 0) return `${header}\n(no applications)`;
  const headers = ["Name", "Domain", "Type", "Zone", "IdP Count", "Session Duration"];
  const rows: Record<string, string>[] = shown.map((app) => ({
    "Name": app.name,
    "Domain": app.domain,
    "Type": app.type,
    "Zone": app.zone_name ?? "—",
    "IdP Count": String((app.allowed_idps ?? []).length),
    "Session Duration": app.session_duration ?? "—",
  }));
  return `${header}\n${formatCSV(headers, rows)}`;
}

function formatPoliciesSection(policies: PolicyWithDuplicates[]): string {
  const header = `## Reusable Policies (${policies.length})`;
  if (policies.length === 0) return `${header}\n(no reusable policies)`;
  const headers = ["Name", "Decision", "Include Rules", "Require Rules", "Duplicate Candidate"];
  const rows: Record<string, string>[] = policies.map((p) => ({
    "Name": p.name,
    "Decision": p.decision,
    "Include Rules": `${p.include.length} rules`,
    "Require Rules": `${p.require.length} rules`,
    "Duplicate Candidate": p.is_duplicate_candidate ? "Yes" : "No",
  }));
  return `${header}\n${formatCSV(headers, rows)}`;
}

function formatIdpsSection(idps: IdpWithCount[]): string {
  const header = `## Identity Providers (${idps.length})`;
  if (idps.length === 0) return `${header}\n(no identity providers)`;
  const headers = ["Name", "Type", "App Count", "SCIM Enabled"];
  const rows: Record<string, string>[] = idps.map((idp) => ({
    "Name": idp.name,
    "Type": idp.type,
    "App Count": String(idp.app_count),
    "SCIM Enabled": idp.scim_enabled ? "Yes" : "No",
  }));
  return `${header}\n${formatCSV(headers, rows)}`;
}

function formatSsoSection(connectors: SsoConnectorRaw[]): string {
  const header = `## SSO Connectors (${connectors.length})`;
  if (connectors.length === 0) return `${header}\n(no SSO connectors)`;
  const headers = ["Name", "Type", "State"];
  const rows: Record<string, string>[] = connectors.map((c) => ({
    "Name": c.name,
    "Type": c.type,
    "State": c.state,
  }));
  return `${header}\n${formatCSV(headers, rows)}`;
}

// ─── Handler ──────────────────────────────────────────────────────

export const accessArchitectureLandscapeHandler = async (
  rawParams: AccessArchitectureLandscapeParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as AccessArchitectureLandscapeParams;
  const accountId = params.account_id;
  const includeZones = params.include_zones !== false;
  const zonesFetch = includeZones
    ? fetchZones(ctx, accountId)
    : Promise.resolve({ success: true, errors: [], messages: [], result: [] as ZoneRaw[] });

  // Step 1: Fetch all APIs in parallel
  const [r1, r2, r3, r4, r5, r6] = await Promise.allSettled([
    fetchApps(ctx, accountId),
    fetchPolicies(ctx, accountId),
    fetchIdps(ctx, accountId),
    fetchSso(ctx, accountId),
    fetchOrg(ctx, accountId),
    zonesFetch,
  ]);

  // Step 2: Check CRITICAL failures
  const appsResult = r1.status === "fulfilled" ? r1.value : null;
  if (!appsResult) throw noDataError("AccessApplication", `account ${accountId}`);
  const policiesResult = r2.status === "fulfilled" ? r2.value : null;
  if (!policiesResult) throw noDataError("AccessPolicy", `account ${accountId}`);
  const idpsResult = r3.status === "fulfilled" ? r3.value : null;
  if (!idpsResult) throw noDataError("AccessIdentityProvider", `account ${accountId}`);

  // Step 3: Extract data (t1–t6)
  const apps = appsResult.result ?? [];
  const reusablePolicies = policiesResult.result ?? [];
  const idps = idpsResult.result ?? [];
  const degraded: string[] = [];
  const ssoConnectors = r4.status === "fulfilled" ? (r4.value.result ?? []) : [];
  if (r4.status === "rejected") degraded.push("SsoConnector");
  const org = r5.status === "fulfilled" ? r5.value.result : null;
  if (r5.status === "rejected") degraded.push("AccessOrganization");
  const rawZones = r6.status === "fulfilled" ? (r6.value.result ?? []) : [];

  // Step 4: Transform (t6–t11)
  const zoneMap = buildZoneMap(rawZones);
  const enrichedApps = enrichApps(apps, zoneMap, params.filter_domain);
  const policiesWithDuplicates = computePolicyDuplicates(reusablePolicies);
  const idpsWithCounts = computeIdpCounts(idps, enrichedApps);
  const filteredAppsByIdp = params.filter_idp_name
    ? deriveFilteredAppsByIdp(enrichedApps, idps, params.filter_idp_name)
        .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()))
    : null;
  const counts = computeSummaryCounts(enrichedApps, policiesWithDuplicates, idpsWithCounts, ssoConnectors, org);
  const sortedApps = [...enrichedApps].sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
  const sortedPolicies = [...policiesWithDuplicates].sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
  const sortedIdps = [...idpsWithCounts].sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));

  // Step 5: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const appsToDisplay = filteredAppsByIdp ?? sortedApps;
  const contextLine = buildContextLine(accountId, counts, params.filter_idp_name);
  const orgSection = formatOrgSection(counts);
  const appsSection = formatAppsSection(appsToDisplay, maxResults, params.filter_idp_name);
  const policiesSection = formatPoliciesSection(sortedPolicies);
  const idpsSection = formatIdpsSection(sortedIdps);
  const ssoSection = formatSsoSection(ssoConnectors);
  const content = [contextLine, orgSection, appsSection, policiesSection, idpsSection, ssoSection].join("\n\n");
  const total = appsToDisplay.length;
  const shown = Math.min(total, maxResults);
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shown, 0);

  // Step 6: Hints
  const hints: string[] = [
    "Application types: self_hosted, saas, ssh, vnc, app_launcher, warp, biso, bookmark",
    "Policy decision values: allow, deny, bypass, non_identity",
    "Reusable policies can be shared across multiple applications; app-level policies are scoped to one app and do not appear in this landscape view",
    "SCIM provisioning state is derived from the scim_config.enabled field on each identity provider",
  ];
  if (counts.duplicate_policy_count > 0) {
    hints.push(`${counts.duplicate_policy_count} reusable policies share identical include/require rule definitions — candidates for consolidation`);
  }
  if (counts.total_apps > 50) {
    hints.push(`Large application inventory (${counts.total_apps} apps) — use filter_domain or filter_idp_name parameters to focus the analysis on a specific onboarding or migration scope`);
  }
  if (counts.idps_with_zero_apps > 0) {
    hints.push(`${counts.idps_with_zero_apps} identity provider(s) have no applications bound — may be unused legacy configurations or recently added IdPs pending app assignment`);
  }
  if (counts.total_sso_connectors === 0) {
    hints.push("No SSO connectors found — SCIM-based provisioning may not be configured for this account");
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};
