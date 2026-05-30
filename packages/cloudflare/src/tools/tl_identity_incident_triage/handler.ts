import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient } from "../../adapter/client";
import { IdentityIncidentTriageInput } from "./schema.js";
import type { IdentityIncidentTriageParams } from "./types.js";
import type {
  ExpiringTokenRow,
  FailedAuthRow,
  BlastRadius,
  SsoHealth,
  ScimHealth,
  IncidentDigest,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";

// ─── Internal raw API types ───────────────────────────────────────

interface SsoConnectorRaw {
  id: string;
  name: string;
  type: string;
  enabled: boolean;
  created_at: string;
  updated_at: string;
}

interface IdentityProviderRaw {
  id: string;
  name: string;
  type: string;
  scim_config?: {
    enabled: boolean;
    remote_idp_initiated?: boolean;
    idp_uid?: string;
    identity_update_behavior?: string;
  };
}

interface ServiceTokenRaw {
  id: string;
  name: string;
  client_id: string;
  expires_at: string | null;
  last_seen_at: string | null;
}

interface AccessLogRaw {
  user_email: string;
  app_domain: string;
  action: string;
  connection: string;
  allowed: boolean;
  created_at: string;
}

interface ZeroTrustUserRaw {
  id: string;
  access_seat: boolean;
  gateway_seat: boolean;
}

interface AccessApplicationRaw {
  id: string;
  allowed_idps?: string[];
}

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchSsoConnectors(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<SsoConnectorRaw[]> {
  const resp = await ctx.provider.get<SsoConnectorRaw[]>(
    `/accounts/${accountId}/sso_connectors`,
  );
  return resp.result ?? [];
}

async function fetchIdentityProviders(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<IdentityProviderRaw[]> {
  const resp = await ctx.provider.get<IdentityProviderRaw[]>(
    `/accounts/${accountId}/access/identity_providers`,
  );
  return resp.result ?? [];
}

async function fetchServiceTokens(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<ServiceTokenRaw[]> {
  const resp = await ctx.provider.get<ServiceTokenRaw[]>(
    `/accounts/${accountId}/access/service_tokens`,
  );
  return resp.result ?? [];
}

async function fetchAccessLogs(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  limit: number,
): Promise<AccessLogRaw[]> {
  const resp = await ctx.provider.get<AccessLogRaw[]>(
    `/accounts/${accountId}/access/logs/access_requests`,
    { limit: String(limit) },
  );
  return resp.result ?? [];
}

async function fetchUsers(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<ZeroTrustUserRaw[]> {
  const resp = await ctx.provider.get<ZeroTrustUserRaw[]>(
    `/accounts/${accountId}/access/users`,
  );
  return resp.result ?? [];
}

async function fetchApps(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<AccessApplicationRaw[]> {
  const resp = await ctx.provider.get<AccessApplicationRaw[]>(
    `/accounts/${accountId}/access/apps`,
  );
  return resp.result ?? [];
}

// ─── Transform helpers ────────────────────────────────────────────

function filterExpiringTokens(
  tokens: ServiceTokenRaw[],
  expiryDays: number,
): ExpiringTokenRow[] {
  const threshold = Date.now() + expiryDays * 86400000;
  return tokens
    .filter((t) => t.expires_at != null && new Date(t.expires_at).getTime() <= threshold)
    .sort((a, b) => {
      if (!a.expires_at) return 1;
      if (!b.expires_at) return -1;
      return new Date(a.expires_at).getTime() - new Date(b.expires_at).getTime();
    })
    .map((t) => ({
      name: t.name,
      client_id: t.client_id,
      status: t.expires_at && new Date(t.expires_at).getTime() < Date.now() ? "EXPIRED" : "EXPIRING_SOON",
      expires_at: t.expires_at ?? "\u2014",
      last_seen_at: t.last_seen_at ?? "\u2014",
    }));
}

function filterFailedAuth(logs: AccessLogRaw[]): FailedAuthRow[] {
  return logs
    .filter((e) => e.allowed === false)
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
    .map((e) => ({
      user_email: e.user_email,
      app_domain: e.app_domain,
      action: e.action,
      connection: e.connection,
      created_at: e.created_at,
    }));
}

function computeBlastRadius(users: ZeroTrustUserRaw[]): BlastRadius {
  return {
    total_users: users.length,
    active_seat_users: users.filter((u) => u.access_seat === true).length,
    gateway_seat_users: users.filter((u) => u.gateway_seat === true).length,
  };
}

function enrichIdpsWithAppCount(
  idps: Array<IdentityProviderRaw & { scim_config: { enabled: boolean } }>,
  apps: AccessApplicationRaw[],
): Array<IdentityProviderRaw & { scim_config: { enabled: boolean }; apps_protected: number }> {
  const idpAppCount: Record<string, number> = {};
  for (const app of apps) {
    for (const idpId of app.allowed_idps ?? []) {
      idpAppCount[idpId] = (idpAppCount[idpId] ?? 0) + 1;
    }
  }
  return idps.map((idp) => ({ ...idp, apps_protected: idpAppCount[idp.id] ?? 0 }));
}

function computeSsoHealth(connectors: SsoConnectorRaw[]): SsoHealth {
  return {
    total: connectors.length,
    enabled_count: connectors.filter((c) => c.enabled === true).length,
    disabled_count: connectors.filter((c) => c.enabled === false).length,
    disabled_names: connectors.filter((c) => c.enabled === false).map((c) => c.name),
  };
}

function computeScimHealth(
  idps: Array<IdentityProviderRaw & { scim_config: { enabled: boolean } }>,
): ScimHealth {
  return {
    total_idps: idps.length,
    scim_enabled_count: idps.filter((p) => p.scim_config.enabled === true).length,
    scim_disabled_count: idps.filter((p) => p.scim_config.enabled !== true).length,
    scim_enabled_idps: idps.filter((p) => p.scim_config.enabled === true).map((p) => p.name),
  };
}

function computeContainmentRecommendation(digest: IncidentDigest): string {
  if (digest.sso_health.disabled_count > 0) {
    return `RESTORE_SSO_CONNECTOR: Re-enable or reconfigure disabled SSO connector(s): ${digest.sso_health.disabled_names.join(", ")}`;
  }
  if (digest.expiring_tokens_count > 0) {
    return `ROTATE_SERVICE_TOKEN: ${digest.expiring_tokens_count} service token(s) expired or expiring soon — rotate via Access dashboard or API`;
  }
  if (digest.scim_health.scim_enabled_count === 0 && digest.scim_health.total_idps > 0) {
    return `ENABLE_SCIM_SYNC: No identity provider has SCIM provisioning enabled — verify SCIM configuration on IdP(s): ${digest.scim_health.scim_enabled_idps.join(", ")}`;
  }
  if (digest.failed_auth_count > 5) {
    return `INVESTIGATE_POLICY: ${digest.failed_auth_count} recent authentication failures detected — review Access policies and IdP connectivity`;
  }
  return "ESCALATE_TO_ARCHITECT: No automated root cause identified — escalate to identity architect for deeper investigation";
}

function buildContent(
  ssoRows: Record<string, string>[],
  idpRows: Record<string, string>[],
  tokenRows: Record<string, string>[],
  authRows: Record<string, string>[],
  digest: IncidentDigest,
  recommendation: string,
  accountId: string,
): string {
  const contextLine = `Identity triage for account ${accountId} — ${ssoRows.length} SSO connector(s), ${idpRows.length} identity provider(s), ${digest.expiring_tokens_count} token(s) expiring, ${digest.blast_radius.active_seat_users} active user(s) at risk`;

  const ssoTable = ssoRows.length > 0
    ? formatCSV(["Name", "Type", "Enabled", "Created At", "Updated At"], ssoRows)
    : "(none)";
  const idpTable = idpRows.length > 0
    ? formatCSV(["Name", "Type", "SCIM Enabled", "Apps Protected"], idpRows)
    : "(none)";
  const tokenTable = tokenRows.length > 0
    ? formatCSV(["Name", "Client ID", "Status", "Expires At", "Last Seen At"], tokenRows)
    : "(none)";
  const authTable = authRows.length > 0
    ? formatCSV(["User Email", "App Domain", "Action", "Connection", "Timestamp"], authRows)
    : "(none)";

  const assessment = [
    `SSO: ${digest.sso_health.total} total, ${digest.sso_health.enabled_count} enabled, ${digest.sso_health.disabled_count} disabled`,
    `SCIM: ${digest.scim_health.total_idps} IdP(s), ${digest.scim_health.scim_enabled_count} with SCIM enabled`,
    `Expiring Tokens: ${digest.expiring_tokens_count}`,
    `Failed Auth Events: ${digest.failed_auth_count}`,
    `Blast Radius: ${digest.blast_radius.total_users} total users, ${digest.blast_radius.active_seat_users} active Access seats, ${digest.blast_radius.gateway_seat_users} Gateway seats`,
    `Total Apps: ${digest.total_apps}`,
  ].join("\n");

  return [
    contextLine,
    "",
    "## SSO Connector Health",
    ssoTable,
    "",
    "## Identity Provider Status",
    idpTable,
    "",
    "## Expiring Service Tokens",
    tokenTable,
    "",
    "## Recent Authentication Failures",
    authTable,
    "",
    "## Incident Assessment",
    assessment,
    "",
    "## Containment Recommendation",
    recommendation,
  ].join("\n");
}

// ─── Handler ──────────────────────────────────────────────────────

export const identityIncidentTriageHandler = async (
  rawParams: IdentityIncidentTriageParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as IdentityIncidentTriageParams;

  // Step 1: Fetch all data in parallel
  const [rSso, rIdp, rTokens, rLogs, rUsers, rApps] = await Promise.allSettled([
    fetchSsoConnectors(ctx, params.account_id),
    fetchIdentityProviders(ctx, params.account_id),
    fetchServiceTokens(ctx, params.account_id),
    fetchAccessLogs(ctx, params.account_id, params.auth_log_limit ?? 25),
    fetchUsers(ctx, params.account_id),
    fetchApps(ctx, params.account_id),
  ]);

  // Critical API failures: raise immediately
  if (rSso.status === "rejected") throw rSso.reason as Error;
  if (rIdp.status === "rejected") throw rIdp.reason as Error;
  if (rTokens.status === "rejected") throw rTokens.reason as Error;

  // Enrichment APIs: degrade gracefully
  const degraded: string[] = [];
  const logsData = rLogs.status === "fulfilled" ? rLogs.value : [];
  if (rLogs.status === "rejected") degraded.push("AccessLogs");
  const usersData = rUsers.status === "fulfilled" ? rUsers.value : [];
  if (rUsers.status === "rejected") degraded.push("Users");
  const appsData = rApps.status === "fulfilled" ? rApps.value : [];
  if (rApps.status === "rejected") degraded.push("Apps");

  // Step 2: Transform — follow blueprint steps t1–t10
  // t1: Extract sso_connectors
  const ssoConnectors = rSso.value;

  // t2: Extract identity_providers, normalise missing scim_config
  const identityProviders = rIdp.value.map((p) => ({
    ...p,
    scim_config: p.scim_config ?? { enabled: false },
  }));

  // t3: Filter expiring tokens
  const expiring_tokens = filterExpiringTokens(rTokens.value, params.token_expiry_days ?? 30);

  // t4: Filter failed auth events
  const failed_auth_events = filterFailedAuth(logsData);

  // t5: Compute blast radius
  const blast_radius = computeBlastRadius(usersData);

  // t6: Enrich IDPs with app count
  const idps_enriched = enrichIdpsWithAppCount(identityProviders, appsData);

  // t7: Compute SSO health
  const sso_health = computeSsoHealth(ssoConnectors);

  // t8: Compute SCIM health
  const scim_health = computeScimHealth(identityProviders);

  // t9: Aggregate incident digest
  const incident_digest: IncidentDigest = {
    sso_health,
    scim_health,
    expiring_tokens_count: expiring_tokens.length,
    failed_auth_count: failed_auth_events.length,
    blast_radius,
    total_apps: appsData.length,
  };

  // t10: Compute containment recommendation
  const recommendation = computeContainmentRecommendation(incident_digest);

  // Step 3: Build output rows
  const ssoRows: Record<string, string>[] = ssoConnectors.map((c) => ({
    "Name": c.name,
    "Type": c.type,
    "Enabled": String(c.enabled),
    "Created At": c.created_at,
    "Updated At": c.updated_at,
  }));

  const idpRows: Record<string, string>[] = idps_enriched.map((p) => ({
    "Name": p.name,
    "Type": p.type,
    "SCIM Enabled": String(p.scim_config.enabled),
    "Apps Protected": String(p.apps_protected),
  }));

  const tokenRows: Record<string, string>[] = expiring_tokens.map((t) => ({
    "Name": t.name,
    "Client ID": t.client_id,
    "Status": t.status,
    "Expires At": t.expires_at,
    "Last Seen At": t.last_seen_at,
  }));

  // Apply token budget against auth failure rows (most variable section)
  const maxAuthRows = getMaxResults("concise");
  const totalAuth = failed_auth_events.length;
  const shownAuth = failed_auth_events.slice(0, maxAuthRows);

  const authRows: Record<string, string>[] = shownAuth.map((e) => ({
    "User Email": e.user_email,
    "App Domain": e.app_domain,
    "Action": e.action,
    "Connection": e.connection,
    "Timestamp": e.created_at,
  }));

  const totalRows =
    ssoRows.length + idpRows.length + expiring_tokens.length + totalAuth;
  const shownRows =
    ssoRows.length + idpRows.length + expiring_tokens.length + shownAuth.length;

  const content = buildContent(
    ssoRows,
    idpRows,
    tokenRows,
    authRows,
    incident_digest,
    recommendation,
    params.account_id,
  );

  const budget = getTokenBudget("concise", ctx.env);
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, totalRows, shownRows, 0,
  );

  // Step 4: Hints
  const hints: string[] = [
    "SSO connector enabled=false means the connector is inactive and will not process any authentication requests.",
    "Service tokens authenticate machine-to-machine requests (CI/CD pipelines, automated services). expires_at is an ISO 8601 UTC timestamp.",
    "SCIM provisioning syncs user and group records from an external identity provider into Cloudflare Access automatically.",
    "Access authentication logs show recent authentication attempts; allowed=false entries indicate failed authentication.",
    "Identity provider types include: azureAD, github, google, okta, onelogin, pingone, saml, centrify, yandex, onetimepin.",
  ];

  if (sso_health.disabled_count > 0) {
    hints.push(`${sso_health.disabled_count} SSO connector(s) are currently disabled — this is the likely root cause of any active SSO outage`);
  }
  if (incident_digest.expiring_tokens_count > 0) {
    hints.push(`${incident_digest.expiring_tokens_count} service token(s) have expired or will expire within ${params.token_expiry_days ?? 30} days — rotate immediately to prevent pipeline authentication failures`);
  }
  if (incident_digest.failed_auth_count > 10) {
    hints.push(`${incident_digest.failed_auth_count} authentication failures in the most recent log entries — investigate IdP connectivity, certificate validity, or Access policy misconfigurations`);
  }
  if (blast_radius.active_seat_users > 100) {
    hints.push(`Blast radius: ${blast_radius.active_seat_users} users hold active Access seats and may be locked out during an identity infrastructure failure`);
  }
  if (scim_health.scim_enabled_count === 0 && scim_health.total_idps > 0) {
    hints.push("No identity provider has SCIM provisioning enabled — user provisioning and de-provisioning must be managed manually");
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};

// Suppress unused import warning
void IdentityIncidentTriageInput;
