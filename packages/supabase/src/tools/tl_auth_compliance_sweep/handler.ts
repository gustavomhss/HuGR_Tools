import type { ToolContext } from "@hugr/kernel/tool";
import type { ToolResult } from "../../types/index.js";
import type { SupabaseProvider } from "../../adapter/client.js";
import { AuthComplianceSweepInput } from "./schema.js";
import type {
  AuthComplianceSweepParams,
  AuthConfigResponse,
  AuthConfigSnapshot,
  SigningKeyResponse,
  SigningKeyItem,
  SigningKeyInventory,
  SigningKeyInventorySummary,
  OAuthClientResponse,
  OAuthClientItem,
  SsoProviderResponse,
  SsoRawResponse,
  AuditEventResponse,
  AuditLogSummary,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/supabase-output.js";
import { noDataError } from "../../adapter/supabase-errors.js";

// ─── Constants ────────────────────────────────────────────────────

const KEY_HEADERS = ["ID", "Status", "Algorithm", "Created At", "Age (Days)", "Policy Compliance"];
const CLIENT_HEADERS = ["Client ID", "Name", "Redirect URIs", "Created At", "Potential Orphan"];
const SSO_HEADERS = ["ID", "Type", "Domain", "Enabled", "Created At"];
const AUDIT_HEADERS = ["Event Action", "Count"];

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchAuthConfig(ctx: ToolContext<SupabaseProvider>, ref: string): Promise<AuthConfigResponse> {
  return ctx.provider.supabase.get<AuthConfigResponse>(`/v1/projects/${ref}/config/auth`);
}

async function fetchSigningKeys(ctx: ToolContext<SupabaseProvider>, ref: string): Promise<SigningKeyResponse[]> {
  const response = await ctx.provider.supabase.get<{ keys: SigningKeyResponse[] }>(`/v1/projects/${ref}/config/auth/signing-keys`);
  return response.keys ?? [];
}

async function fetchOAuthClients(ctx: ToolContext<SupabaseProvider>): Promise<OAuthClientResponse[]> {
  return ctx.provider.supabase.get<OAuthClientResponse[]>(`/auth/admin/oauth/clients`);
}

async function fetchSsoProviders(ctx: ToolContext<SupabaseProvider>, ref: string): Promise<SsoRawResponse> {
  return ctx.provider.supabase.get<SsoRawResponse>(`/v1/projects/${ref}/config/auth/sso/providers`);
}

async function fetchAuditLogPages(
  ctx: ToolContext<SupabaseProvider>,
  pageSize: number,
  degraded: string[],
): Promise<AuditEventResponse[]> {
  const all: AuditEventResponse[] = [];
  let page = 1;
  try {
    while (true) {
      const resp = await ctx.provider.supabase.get<{ entries?: AuditEventResponse[] }>(
        `/auth/admin/audit`,
        { page: String(page), page_size: String(pageSize) },
      );
      const entries = resp.entries ?? [];
      if (entries.length === 0) break;
      all.push(...entries);
      page++;
    }
  } catch {
    degraded.push("AuthSettings");
  }
  return all;
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeSigningKeyInventory(keys: SigningKeyResponse[], maxAgeDays: number): SigningKeyInventory {
  const now = Date.now();
  const items: SigningKeyItem[] = keys.map(k => {
    const age_days = Math.floor((now - new Date(k.created_at).getTime()) / (1000 * 60 * 60 * 24));
    return { ...k, age_days, overdue: age_days > maxAgeDays };
  }).sort((a, b) => b.age_days - a.age_days);
  const summary: SigningKeyInventorySummary = {
    total: items.length,
    active: items.filter(k => k.status === "active").length,
    legacy: items.filter(k => k.status === "legacy").length,
    overdueCount: items.filter(k => k.overdue).length,
  };
  return { items, summary };
}

function computeOAuthClients(raw: OAuthClientResponse[]): { items: OAuthClientItem[]; orphanCount: number } {
  const items: OAuthClientItem[] = raw.map(c => {
    const name = c.name || "";
    const uris = Array.isArray(c.redirect_uris) ? c.redirect_uris : [];
    return {
      client_id: c.client_id,
      name: name || "(unnamed)",
      redirect_uris_display: uris.join(", ") || "(none)",
      created_at: c.created_at,
      potential_orphan: name.trim() === "" || uris.length === 0,
    };
  }).sort((a, b) => a.created_at.localeCompare(b.created_at));
  return { items, orphanCount: items.filter(c => c.potential_orphan).length };
}

function computeSsoProviders(raw: SsoRawResponse): SsoProviderResponse[] {
  const providers = Array.isArray(raw) ? raw : ((raw as { providers?: SsoProviderResponse[] }).providers ?? []);
  return [...providers].map(p => ({ ...p, domain: p.domain || "(no domain)" })).sort((a, b) => {
    const t = a.type.localeCompare(b.type);
    return t !== 0 ? t : a.domain.localeCompare(b.domain);
  });
}

function filterAuditEvents(
  events: AuditEventResponse[],
  start: string | null | undefined,
  end: string | null | undefined,
): AuditEventResponse[] {
  if (!start && !end) return events;
  const s = start ? new Date(start).getTime() : -Infinity;
  const e = end ? new Date(end).getTime() : Infinity;
  return events.filter(ev => { const t = new Date(ev.created_at).getTime(); return t >= s && t <= e; });
}

function computeAuditLogSummary(events: AuditEventResponse[]): AuditLogSummary {
  if (events.length === 0) return { action_groups: [], date_range_actual: null, total_events: 0 };
  const counts = new Map<string, number>();
  for (const e of events) counts.set(e.action, (counts.get(e.action) ?? 0) + 1);
  const action_groups = [...counts.entries()].map(([action, count]) => ({ action, count })).sort((a, b) => b.count - a.count);
  const sorted = events.map(e => e.created_at).sort();
  return { action_groups, date_range_actual: { earliest: sorted[0]!, latest: sorted[sorted.length - 1]! }, total_events: events.length };
}

// ─── Format helpers ───────────────────────────────────────────────

function extractAuthSnapshot(c: AuthConfigResponse): AuthConfigSnapshot {
  return {
    site_url: c.site_url, jwt_exp: c.jwt_exp, disable_signup: c.disable_signup,
    mfa_enforced: c.mfa_max_enrolled_factors > 0, mfa_max_enrolled_factors: c.mfa_max_enrolled_factors,
    external_email_enabled: c.external_email_enabled, external_phone_enabled: c.external_phone_enabled,
    external_google_enabled: c.external_google_enabled, external_github_enabled: c.external_github_enabled,
    external_azure_enabled: c.external_azure_enabled, password_min_length: c.password_min_length,
    mailer_secure_email_change_enabled: c.mailer_secure_email_change_enabled,
    security_manual_linking_enabled: c.security_manual_linking_enabled, smtp_admin_email: c.smtp_admin_email,
  };
}

function buildAuthControlsKV(s: AuthConfigSnapshot): string {
  return [
    `site_url: ${s.site_url}`, `jwt_exp: ${s.jwt_exp}`, `disable_signup: ${s.disable_signup}`,
    `mfa_enforced: ${s.mfa_enforced}`, `mfa_max_enrolled_factors: ${s.mfa_max_enrolled_factors}`,
    `external_email_enabled: ${s.external_email_enabled}`, `external_phone_enabled: ${s.external_phone_enabled}`,
    `external_google_enabled: ${s.external_google_enabled}`, `external_github_enabled: ${s.external_github_enabled}`,
    `external_azure_enabled: ${s.external_azure_enabled}`, `password_min_length: ${s.password_min_length}`,
    `mailer_secure_email_change_enabled: ${s.mailer_secure_email_change_enabled}`,
    `security_manual_linking_enabled: ${s.security_manual_linking_enabled}`,
    `smtp_admin_email: ${s.smtp_admin_email ?? "(none)"}`,
  ].join("\n");
}

function buildKeySection(items: SigningKeyItem[], maxResults: number): string {
  if (items.length === 0) return "(no signing keys)";
  const rows: Record<string, string>[] = items.slice(0, maxResults).map(k => ({
    "ID": k.id, "Status": k.status, "Algorithm": k.algorithm, "Created At": k.created_at,
    "Age (Days)": String(k.age_days), "Policy Compliance": k.overdue ? "Overdue" : "Compliant",
  }));
  return formatCSV(KEY_HEADERS, rows);
}

function buildClientSection(items: OAuthClientItem[], maxResults: number): string {
  if (items.length === 0) return "(no OAuth clients registered)";
  const rows: Record<string, string>[] = items.slice(0, maxResults).map(c => ({
    "Client ID": c.client_id, "Name": c.name, "Redirect URIs": c.redirect_uris_display,
    "Created At": c.created_at, "Potential Orphan": String(c.potential_orphan),
  }));
  return formatCSV(CLIENT_HEADERS, rows);
}

function buildSsoSection(providers: SsoProviderResponse[], maxResults: number): string {
  if (providers.length === 0) return "(no SSO providers configured)";
  const rows: Record<string, string>[] = providers.slice(0, maxResults).map(p => ({
    "ID": p.id, "Type": p.type, "Domain": p.domain, "Enabled": String(p.enabled), "Created At": p.created_at,
  }));
  return formatCSV(SSO_HEADERS, rows);
}

function buildAuditSection(summary: AuditLogSummary, maxResults: number): string {
  if (summary.action_groups.length === 0) return "(no audit events in date range)";
  const rows: Record<string, string>[] = summary.action_groups.slice(0, maxResults).map(g => ({
    "Event Action": g.action, "Count": String(g.count),
  }));
  return formatCSV(AUDIT_HEADERS, rows);
}

function buildHints(
  params: AuthComplianceSweepParams,
  keySummary: SigningKeyInventorySummary,
  oauthClientCount: number,
  orphanCount: number,
  ssoProviderCount: number,
  filteredEventCount: number,
  degraded: string[],
): string[] {
  const maxAge = params.rotation_max_age_days ?? 90;
  const hints: string[] = [
    "Quarterly mode collects AuthConfig security baseline, SigningKey inventory, OAuthClient registry, and SsoProvider inventory. SOC 2 mode collects AuthConfig snapshot, SigningKey inventory, and a paginated auth audit log.",
    "SigningKey records expose created_at but not deactivated_at, deleted_at, or rotation_reason. Supplement API output with external change management records for complete rotation evidence.",
    "The AuthSettings audit log endpoint has no date-range filter parameter. All available log pages are fetched and filtered programmatically using the supplied date window — this may be slow on large log datasets.",
    "OAuthClient potential_orphan flag triggers when name is empty or redirect_uris is empty. Validate orphan status manually before revocation.",
  ];
  if (keySummary.overdueCount > 0) {
    hints.push(`${keySummary.overdueCount} signing key(s) exceed the ${maxAge}-day rotation policy threshold and require rotation.`);
  }
  if (params.audit_mode === "quarterly" && orphanCount > 0) {
    hints.push(`${orphanCount} OAuth client(s) flagged as potential orphans (empty name or no redirect URIs). Review for revocation.`);
  }
  if (params.audit_mode === "quarterly" && ssoProviderCount === 0) {
    hints.push("No SSO providers configured. SSO Provider Inventory section is empty.");
  }
  if (params.audit_mode === "quarterly" && oauthClientCount === 0) {
    hints.push("No OAuth clients registered. OAuth Client Registry section is empty.");
  }
  if (params.audit_mode === "soc2" && filteredEventCount === 0) {
    hints.push("No audit log events found within the specified date range. Verify audit_log_start_date and audit_log_end_date values.");
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable.`);
  }
  return hints;
}

// ─── Handler ──────────────────────────────────────────────────────

export const authComplianceSweepHandler= async (rawParams: Record<string, unknown>, ctx: ToolContext<SupabaseProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as AuthComplianceSweepParams;
  const degraded: string[] = [];
  const maxAge = params.rotation_max_age_days ?? 90;

  // Step 1: Always fetch c1 + c2 in parallel
  const [r1, r2] = await Promise.allSettled([
    fetchAuthConfig(ctx, params.ref),
    fetchSigningKeys(ctx, params.ref),
  ]);
  if (r1.status === "rejected") throw noDataError("AuthConfig", `project ${params.ref}`);
  const authConfig = r1.value;
  const rawKeys = r2.status === "fulfilled" && Array.isArray(r2.value) ? r2.value : [];
  if (r2.status === "rejected" || !Array.isArray(r2.value)) degraded.push("SigningKey");

  // Step 2: Transform common data (t1, t2)
  const snapshot = extractAuthSnapshot(authConfig);
  const keyInventory = computeSigningKeyInventory(rawKeys, maxAge);
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");

  // Step 3: Mode-specific fetching + transform
  let parts: string[];
  let oauthClientCount = 0;
  let orphanCount = 0;
  let ssoProviderCount = 0;
  let filteredEventCount = 0;

  if (params.audit_mode === "quarterly") {
    const [r3, r4] = await Promise.allSettled([fetchOAuthClients(ctx), fetchSsoProviders(ctx, params.ref)]);
    if (r3.status === "rejected") degraded.push("OAuthClient");
    if (r4.status === "rejected") degraded.push("SsoProvider");
    const rawClients = r3.status === "fulfilled" ? r3.value : [];
    const rawSso: SsoRawResponse = r4.status === "fulfilled" ? r4.value : { providers: [] };
    const { items: clients, orphanCount: oc } = computeOAuthClients(rawClients);
    const ssoProviders = computeSsoProviders(rawSso);
    oauthClientCount = clients.length;
    orphanCount = oc;
    ssoProviderCount = ssoProviders.length;
    parts = [
      "\n## Auth Security Controls", buildAuthControlsKV(snapshot),
      "\n## Signing Key Inventory", buildKeySection(keyInventory.items, maxResults),
      "\n## OAuth Client Registry", buildClientSection(clients, maxResults),
      "\n## SSO Provider Inventory", buildSsoSection(ssoProviders, maxResults),
    ];
  } else {
    const auditEvents = await fetchAuditLogPages(ctx, params.audit_log_page_size ?? 100, degraded);
    const filtered = filterAuditEvents(auditEvents, params.audit_log_start_date, params.audit_log_end_date);
    const auditSummary = computeAuditLogSummary(filtered);
    filteredEventCount = auditSummary.total_events;
    parts = [
      "\n## Auth Security Controls", buildAuthControlsKV(snapshot),
      "\n## Signing Key Inventory", buildKeySection(keyInventory.items, maxResults),
      "\n## Auth Audit Log Summary (SOC 2)", buildAuditSection(auditSummary, maxResults),
    ];
  }

  // Step 4: Assemble output + enforce budget
  const contextLine = `Compliance sweep for project ${params.ref} | Mode: ${params.audit_mode} | Signing keys: ${keyInventory.summary.total} | Overdue: ${keyInventory.summary.overdueCount} | Rotation policy: ${maxAge}d`;
  const content = [contextLine, ...parts].join("\n");
  const shown = Math.min(keyInventory.items.length, maxResults);
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, keyInventory.summary.total, shown, 0);

  // Step 5: Hints
  const hints = buildHints(params, keyInventory.summary, oauthClientCount, orphanCount, ssoProviderCount, filteredEventCount, degraded);

  return { content: trimmed, hints, pagination };
};

void AuthComplianceSweepInput;
