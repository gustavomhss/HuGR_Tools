import type { ToolContext } from "@hugr/kernel/tool";
import type { ToolResult } from "../../types/index.js";
import type { SupabaseProvider } from "../../adapter/client.js";
import { SsoProviderStatusInput } from "./schema.js";
import type {
  SsoProviderStatusParams,
  SsoProviderItem,
  SsoProviderDetail,
  SamlMetadataResponse,
  AuditLogEntry,
  AuditLogResponse,
  ConflictAnalysis,
  TriageSummary,
  OnboardingSummary,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/supabase-output.js";
import { noDataError } from "../../adapter/supabase-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchSsoProviders(
  ctx: ToolContext<SupabaseProvider>,
  projectRef: string,
): Promise<unknown> {
  return ctx.provider.supabase.get<unknown>(
    `/v1/projects/${projectRef}/config/auth/sso/providers`,
    {},
  );
}

async function fetchSsoProviderDetail(
  ctx: ToolContext<SupabaseProvider>,
  projectRef: string,
  providerId: string,
): Promise<SsoProviderDetail | null> {
  return ctx.provider.supabase.get<SsoProviderDetail | null>(
    `/v1/projects/${projectRef}/config/auth/sso/providers/${providerId}`,
    {},
  );
}

async function fetchSamlMetadata(ctx: ToolContext<SupabaseProvider>): Promise<SamlMetadataResponse | null> {
  return ctx.provider.supabase.get<SamlMetadataResponse | null>("/auth/saml/metadata", {});
}

async function fetchAuditLogs(
  ctx: ToolContext<SupabaseProvider>,
  failureOnsetTime: string | null,
): Promise<AuditLogResponse | null> {
  const defaultOnset = new Date(Date.now() - 86400000).toISOString();
  const queryFrom = failureOnsetTime ?? defaultOnset;
  return ctx.provider.supabase.get<AuditLogResponse | null>("/auth/admin/audit", {
    query_from: queryFrom,
    page: "1",
    per_page: "100",
  });
}

// ─── Extract / Filter helpers ────────────────────────────────────

function normalizeProvider(p: Record<string, unknown>): SsoProviderItem {
  // The Supabase SSO API has field name mismatches vs our canonical type:
  //   API: domains: [{domain: "x.com"}]   ->  our type: domain: string | string[]
  //   API: disabled: null                  ->  our type: enabled: boolean
  //   API: no "type" field, but has saml/oidc sub-object
  const item = p as unknown as SsoProviderItem & {
    domains?: Array<{ domain: string }>;
    disabled?: boolean | null;
  };

  // Normalize domains array-of-objects -> domain string|string[]
  if (!item.domain && Array.isArray(item.domains)) {
    const domainStrings = item.domains.map(d => d.domain);
    item.domain = domainStrings.length === 1 ? domainStrings[0]! : domainStrings;
  }

  // Normalize disabled -> enabled (API uses disabled:null for enabled providers)
  if (item.enabled === undefined && item.disabled !== undefined) {
    item.enabled = !item.disabled;
  }

  // Infer type from presence of saml/oidc sub-object if missing
  if (!item.type) {
    const raw = p as Record<string, unknown>;
    if (raw["saml"]) item.type = "saml";
    else if (raw["oidc"]) item.type = "oidc";
    else item.type = "unknown";
  }

  return item;
}

function extractProviders(raw: unknown): SsoProviderItem[] {
  if (Array.isArray(raw)) return (raw as Record<string, unknown>[]).map(normalizeProvider);
  const obj = raw as { items?: Record<string, unknown>[] };
  return (obj?.items ?? []).map(normalizeProvider);
}

function filterByDomain(providers: SsoProviderItem[], domain: string): SsoProviderItem[] {
  return providers.filter(p => {
    if (Array.isArray(p.domain)) return p.domain.includes(domain);
    return p.domain === domain;
  });
}

function resolveProviderId(
  params: SsoProviderStatusParams,
  domainMatches: SsoProviderItem[],
): string | null {
  if (params.provider_id) return params.provider_id;
  if (domainMatches.length === 1) return domainMatches[0]!.id;
  if (domainMatches.length > 1 && params.mode === "triage") return domainMatches[0]!.id;
  return null;
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeConflictAnalysis(
  domainMatches: SsoProviderItem[],
  mode: string,
): ConflictAnalysis | null {
  if (mode !== "onboarding") return null;
  return {
    has_conflict: domainMatches.length > 0,
    conflict_count: domainMatches.length,
    conflicting_providers: domainMatches.map(p => ({
      id: p.id,
      type: p.type,
      enabled: p.enabled,
      domain: p.domain,
    })),
  };
}

function enrichProviderDetail(raw: SsoProviderDetail | null): SsoProviderDetail | null {
  if (raw === null) return null;
  // Normalize the detail response the same way as list items
  const normalized = normalizeProvider(raw as unknown as Record<string, unknown>) as unknown as SsoProviderDetail;
  const certPresent = Boolean(normalized.saml?.cert && normalized.saml.cert.length > 0);
  const certTruncated =
    normalized.type === "saml" && normalized.saml?.cert
      ? normalized.saml.cert.substring(0, 64) + "..."
      : null;
  return { ...normalized, cert_present: certPresent, cert_truncated: certTruncated };
}

function filterAuditEvents(
  raw: AuditLogResponse | null,
  mode: string,
): AuditLogEntry[] | null {
  if (mode !== "triage") return null;
  if (!raw?.data || raw.data.length === 0) return [];
  return raw.data
    .filter(e => {
      const lower = e.action.toLowerCase();
      return lower.includes("sso") || lower.includes("login") || lower.includes("saml");
    })
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
    .slice(0, 50);
}

function computeTriageSummary(
  resolvedProviderId: string | null,
  detail: SsoProviderDetail | null,
  filteredAudit: AuditLogEntry[] | null,
  domainMatchCount: number,
  mode: string,
): TriageSummary | null {
  if (mode !== "triage") return null;
  const audit = filteredAudit ?? [];
  return {
    affected_provider_id: resolvedProviderId,
    provider_found: detail !== null,
    provider_enabled: detail?.enabled ?? null,
    cert_present: detail?.cert_present ?? false,
    cert_truncated: detail?.cert_truncated ?? null,
    provider_type: detail?.type ?? null,
    audit_event_count: audit.length,
    earliest_failure: audit.length > 0 ? audit[audit.length - 1]!.created_at : null,
    latest_failure: audit.length > 0 ? audit[0]!.created_at : null,
    domain_match_count: domainMatchCount,
  };
}

function computeOnboardingSummary(
  totalProviders: number,
  conflictAnalysis: ConflictAnalysis | null,
  detail: SsoProviderDetail | null,
  metadata: SamlMetadataResponse | null,
  mode: string,
): OnboardingSummary | null {
  if (mode !== "onboarding") return null;
  return {
    total_existing_providers: totalProviders,
    has_conflict: conflictAnalysis?.has_conflict ?? false,
    conflict_count: conflictAnalysis?.conflict_count ?? 0,
    provider_verified: detail !== null,
    provider_id: detail?.id ?? null,
    provider_enabled: detail?.enabled ?? null,
    provider_type: detail?.type ?? null,
    saml_metadata_available: metadata !== null,
    saml_metadata_xml: metadata?.xml ?? null,
  };
}

// ─── Format helpers ──────────────────────────────────────────────

function buildProvidersTable(allProviders: SsoProviderItem[], maxResults: number): string {
  const shown = allProviders.slice(0, maxResults);
  const headers = ["Provider ID", "Type", "Domain", "Enabled", "Created At"];
  const rows: Record<string, string>[] = shown.map(p => ({
    "Provider ID": p.id,
    "Type": p.type,
    "Domain": Array.isArray(p.domain) ? p.domain.join(", ") : p.domain,
    "Enabled": String(p.enabled),
    "Created At": p.created_at,
  }));
  return formatCSV(headers, rows);
}

function buildOnboardingSections(
  conflictAnalysis: ConflictAnalysis | null,
  detail: SsoProviderDetail | null,
  onboardingSummary: OnboardingSummary | null,
): string[] {
  const parts: string[] = [];

  parts.push("\n## Onboarding: Conflict Analysis");
  if (conflictAnalysis !== null) {
    parts.push(`has_conflict: ${conflictAnalysis.has_conflict}`);
    parts.push(`conflict_count: ${conflictAnalysis.conflict_count}`);
    if (conflictAnalysis.conflicting_providers.length > 0) {
      const ids = conflictAnalysis.conflicting_providers.map(p => p.id).join(", ");
      parts.push(`conflicting_provider_ids: ${ids}`);
    }
  }

  parts.push("\n## Onboarding: Provider Record Verification");
  if (detail !== null) {
    parts.push(`provider_id: ${detail.id}`);
    parts.push(`type: ${detail.type}`);
    parts.push(`enabled: ${detail.enabled}`);
    parts.push(`domain: ${Array.isArray(detail.domain) ? detail.domain.join(", ") : detail.domain}`);
    parts.push(`cert_present: ${detail.cert_present ?? false}`);
    if (detail.cert_truncated) parts.push(`cert_preview: ${detail.cert_truncated}`);
  } else {
    parts.push("provider_verified: false");
    parts.push("No provider_id resolved — supply provider_id or ensure domain matches an existing provider.");
  }

  parts.push("\n## Onboarding: SAML SP Metadata");
  if (onboardingSummary !== null) {
    parts.push(`saml_metadata_available: ${onboardingSummary.saml_metadata_available}`);
    if (onboardingSummary.saml_metadata_xml !== null) {
      parts.push(`saml_metadata_xml: ${onboardingSummary.saml_metadata_xml}`);
    }
  }

  return parts;
}

function buildTriageSections(
  detail: SsoProviderDetail | null,
  filteredAudit: AuditLogEntry[] | null,
  triageSummary: TriageSummary | null,
  maxResults: number,
): string[] {
  const parts: string[] = [];

  parts.push("\n## Triage: Provider Certificate Configuration");
  if (detail !== null) {
    parts.push(`provider_id: ${detail.id}`);
    parts.push(`type: ${detail.type}`);
    parts.push(`enabled: ${detail.enabled}`);
    parts.push(`cert_present: ${detail.cert_present ?? false}`);
    if (detail.cert_truncated) parts.push(`cert_preview: ${detail.cert_truncated}`);
    if (detail.saml?.entity_id) parts.push(`entity_id: ${detail.saml.entity_id}`);
  } else {
    parts.push("cert_present: false");
    parts.push("Provider detail unavailable — provider not found or c2 call failed.");
  }

  const audit = filteredAudit ?? [];
  const shownAudit = audit.slice(0, maxResults);
  parts.push(`\n## Triage: Audit Log Failures (${shownAudit.length} of ${audit.length})`);
  if (shownAudit.length === 0) {
    parts.push("No SSO-related audit events found.");
  } else {
    const headers = ["Timestamp", "Actor ID", "Action", "IP Address", "Level"];
    const rows: Record<string, string>[] = shownAudit.map(e => ({
      "Timestamp": e.created_at,
      "Actor ID": e.actor_id,
      "Action": e.action,
      "IP Address": e.ip_address,
      "Level": e.level,
    }));
    parts.push(formatCSV(headers, rows));
  }

  if (triageSummary !== null) {
    parts.push("\n## Triage: Failure Summary");
    parts.push(`affected_provider_id: ${triageSummary.affected_provider_id ?? "null"}`);
    parts.push(`provider_found: ${triageSummary.provider_found}`);
    parts.push(`provider_enabled: ${triageSummary.provider_enabled ?? "null"}`);
    parts.push(`cert_present: ${triageSummary.cert_present}`);
    parts.push(`provider_type: ${triageSummary.provider_type ?? "null"}`);
    parts.push(`audit_event_count: ${triageSummary.audit_event_count}`);
    parts.push(`earliest_failure: ${triageSummary.earliest_failure ?? "null"}`);
    parts.push(`latest_failure: ${triageSummary.latest_failure ?? "null"}`);
    parts.push(`domain_match_count: ${triageSummary.domain_match_count}`);
  }

  return parts;
}

function buildOutput(
  params: SsoProviderStatusParams,
  allProviders: SsoProviderItem[],
  conflictAnalysis: ConflictAnalysis | null,
  detail: SsoProviderDetail | null,
  metadata: SamlMetadataResponse | null,
  filteredAudit: AuditLogEntry[] | null,
  triageSummary: TriageSummary | null,
  onboardingSummary: OnboardingSummary | null,
  maxResults: number,
): string {
  const contextLine =
    `SSO provider ${params.mode} for domain ${params.domain} on project ${params.project_ref}` +
    ` — ${allProviders.length} existing providers, mode: ${params.mode}`;
  const parts: string[] = [contextLine];

  parts.push("\n## Existing SSO Providers (Domain Conflict Check)");
  parts.push(buildProvidersTable(allProviders, maxResults));

  if (params.mode === "onboarding") {
    parts.push(...buildOnboardingSections(conflictAnalysis, detail, onboardingSummary));
  }
  if (params.mode === "triage") {
    parts.push(...buildTriageSections(detail, filteredAudit, triageSummary, maxResults));
  }

  return parts.join("\n");
}

function buildHints(
  params: SsoProviderStatusParams,
  conflictAnalysis: ConflictAnalysis | null,
  detail: SsoProviderDetail | null,
  metadata: SamlMetadataResponse | null,
  filteredAudit: AuditLogEntry[] | null,
  domainMatches: SsoProviderItem[],
  degraded: string[],
): string[] {
  const hints: string[] = [
    "SSO provider type values: 'saml' for SAML 2.0 federation; 'oidc' for OpenID Connect enterprise SSO.",
    "In onboarding mode, the SAML SP metadata URL is /auth/saml/metadata — provide this URL or the returned XML directly to the customer's IT administrator to configure their IdP.",
    "In triage mode, provider.saml.cert is the IdP certificate Supabase uses to verify SAML assertions. A certificate mismatch (IdP renewed its cert but Supabase was not updated) is the most common root cause of enterprise SSO login failures.",
    "Audit log entries from /auth/admin/audit do not include a direct provider_id reference. Correlation to the failing provider relies on SSO/SAML action keyword filtering and timestamp proximity to the failure onset.",
    "SsoProvider domain field may be a string or an array of strings depending on provider configuration. Both cases are handled transparently in domain conflict matching.",
  ];

  if (params.mode === "onboarding" && conflictAnalysis?.has_conflict === true) {
    hints.push(
      `${conflictAnalysis.conflict_count} existing SSO provider(s) already mapped to domain ${params.domain} — creating another provider for this domain may result in a conflict error or ambiguous routing for enterprise users.`,
    );
  }
  if (params.mode === "onboarding" && metadata === null) {
    hints.push(
      "SAML SP metadata endpoint returned no data. The customer's IT administrator cannot complete IdP configuration without SP metadata. Verify that the auth service is reachable and SAML is enabled for the project.",
    );
  }
  if (params.mode === "triage" && detail?.enabled === false) {
    hints.push(
      `SSO provider for domain ${params.domain} is currently disabled. This is likely the direct cause of login failures independent of certificate issues — re-enable the provider after fixing the certificate.`,
    );
  }
  if (params.mode === "triage" && detail !== null && !(detail.cert_present ?? false)) {
    hints.push(
      `No SAML certificate found in the provider record for domain ${params.domain}. The IdP certificate must be supplied via the Supabase dashboard or API update before SSO logins can succeed.`,
    );
  }
  if (params.mode === "triage" && (filteredAudit?.length ?? -1) === 0) {
    hints.push(
      "No SSO-related audit entries found in the failure window. Try expanding the failure_onset_time window to capture earlier events, or verify that audit logging is enabled for this project's auth service.",
    );
  }
  if (params.mode === "triage" && domainMatches.length === 0) {
    hints.push(
      `No existing SSO provider matched domain ${params.domain}. Verify the domain spelling or supply the provider_id parameter directly to inspect a specific provider by its UUID.`,
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const ssoProviderStatusHandler= async (rawParams: Record<string, unknown>, ctx: ToolContext<SupabaseProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as SsoProviderStatusParams;

  // Step 1: c1 — CRITICAL
  const rawProviders = await fetchSsoProviders(ctx, params.project_ref);
  const allProviders = extractProviders(rawProviders);

  if (allProviders.length === 0) {
    throw noDataError("SsoProvider", `project ${params.project_ref}`);
  }

  // t2: domain filter + resolved_provider_id
  const domainMatches = filterByDomain(allProviders, params.domain);
  const resolvedProviderId = resolveProviderId(params, domainMatches);

  // Step 2: c2 + c3 + c4 in parallel (mode-guarded, c2 guarded on resolvedProviderId)
  const [r2, r3, r4] = await Promise.allSettled([
    resolvedProviderId !== null
      ? fetchSsoProviderDetail(ctx, params.project_ref, resolvedProviderId)
      : (Promise.resolve(null) as Promise<SsoProviderDetail | null>),
    params.mode === "onboarding"
      ? fetchSamlMetadata(ctx)
      : (Promise.resolve(null) as Promise<SamlMetadataResponse | null>),
    params.mode === "triage"
      ? fetchAuditLogs(ctx, params.failure_onset_time ?? null)
      : (Promise.resolve(null) as Promise<AuditLogResponse | null>),
  ]);

  const degraded: string[] = [];
  const rawDetail: SsoProviderDetail | null = r2.status === "fulfilled" ? r2.value : null;
  if (r2.status === "rejected") degraded.push("SsoProviderDetail");
  const rawMetadata: SamlMetadataResponse | null = r3.status === "fulfilled" ? r3.value : null;
  if (r3.status === "rejected") degraded.push("SamlMetadata");
  const rawAudit: AuditLogResponse | null = r4.status === "fulfilled" ? r4.value : null;
  if (r4.status === "rejected") degraded.push("AuditLog");

  // Steps t3–t7: Transform
  const conflictAnalysis = computeConflictAnalysis(domainMatches, params.mode);
  const providerDetail = enrichProviderDetail(rawDetail);
  const filteredAudit = filterAuditEvents(rawAudit, params.mode);
  const triageSummary = computeTriageSummary(
    resolvedProviderId, providerDetail, filteredAudit, domainMatches.length, params.mode,
  );
  const onboardingSummary = computeOnboardingSummary(
    allProviders.length, conflictAnalysis, providerDetail, rawMetadata, params.mode,
  );

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const content = buildOutput(
    params, allProviders, conflictAnalysis, providerDetail, rawMetadata,
    filteredAudit, triageSummary, onboardingSummary, maxResults,
  );

  const totalItems = allProviders.length + (filteredAudit?.length ?? 0);
  const shownItems =
    Math.min(allProviders.length, maxResults) + Math.min(filteredAudit?.length ?? 0, maxResults);
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, totalItems, shownItems, 0,
  );

  // Step 4: Hints
  const hints = buildHints(
    params, conflictAnalysis, providerDetail, rawMetadata, filteredAudit, domainMatches, degraded,
  );

  return { content: trimmed, hints, pagination };
};

void SsoProviderStatusInput;
