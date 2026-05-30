// ─── Imports ─────────────────────────────────────────────────────

import type { ToolContext } from "@hugr/kernel/tool";
import type { ToolResult } from "../../types/index.js";
import type { SupabaseProvider } from "../../adapter/client.js";
import { TpaSetupVerificationInput } from "./schema.js";
import type {
  TpaSetupVerificationParams,
  ThirdPartyAuthEntry,
  CustomOAuthProviderEntry,
  AuthConfigResponse,
  ThirdPartyAuthDetail,
  CustomOAuthProviderDetail,
  AuditLogEntry,
  ConflictResult,
  ConfigCompatibility,
  CredentialVerification,
  AuthEvents,
  VerificationReport,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/supabase-output.js";
import { noDataError } from "../../adapter/supabase-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchThirdPartyAuthList(
  ctx: ToolContext<SupabaseProvider>,
  ref: string,
): Promise<ThirdPartyAuthEntry[]> {
  const res = await ctx.provider.supabase.get<{ data: ThirdPartyAuthEntry[] }>(
    `/v1/projects/${ref}/config/auth/third-party-auth`,
  );
  return res.data ?? [];
}

async function fetchCustomOAuthProviders(
  ctx: ToolContext<SupabaseProvider>,
): Promise<CustomOAuthProviderEntry[]> {
  // Custom OAuth providers are on the GoTrue Admin API, not Management API
  if (!ctx.provider.gotrue) return [];
  const res = await ctx.provider.gotrue.get<{ providers?: CustomOAuthProviderEntry[]; data?: CustomOAuthProviderEntry[] }>(
    `/admin/custom-providers`,
  );
  return res.providers ?? res.data ?? [];
}

async function fetchAuthConfig(
  ctx: ToolContext<SupabaseProvider>,
  ref: string,
): Promise<AuthConfigResponse> {
  return ctx.provider.supabase.get<AuthConfigResponse>(`/v1/projects/${ref}/config/auth`);
}

async function fetchThirdPartyAuthDetail(
  ctx: ToolContext<SupabaseProvider>,
  ref: string,
  tpaId: string,
): Promise<ThirdPartyAuthDetail | null> {
  try {
    return await ctx.provider.supabase.get<ThirdPartyAuthDetail>(
      `/v1/projects/${ref}/config/auth/third-party-auth/${tpaId}`,
    );
  } catch {
    return null;
  }
}

async function fetchCustomOAuthProviderDetail(
  ctx: ToolContext<SupabaseProvider>,
  identifier: string,
): Promise<CustomOAuthProviderDetail | null> {
  // Custom OAuth providers are on GoTrue Admin API
  if (!ctx.provider.gotrue) return null;
  try {
    return await ctx.provider.gotrue.get<CustomOAuthProviderDetail>(
      `/admin/custom-providers/${identifier}`,
    );
  } catch {
    return null;
  }
}

async function fetchAuditLogs(ctx: ToolContext<SupabaseProvider>): Promise<AuditLogEntry[]> {
  // Audit logs are on GoTrue Admin API
  if (!ctx.provider.gotrue) return [];
  try {
    const res = await ctx.provider.gotrue.get<{ data?: AuditLogEntry[]; audit_log_entries?: AuditLogEntry[] }>(
      `/admin/audit`,
      { page: "1", per_page: "50" },
    );
    return res.data ?? res.audit_log_entries ?? [];
  } catch {
    return [];
  }
}

// ─── Fetch orchestration ──────────────────────────────────────────

async function fetchCriticalData(
  ctx: ToolContext<SupabaseProvider>,
  params: TpaSetupVerificationParams,
): Promise<{ tpaList: ThirdPartyAuthEntry[]; oidcList: CustomOAuthProviderEntry[]; authConfig: AuthConfigResponse }> {
  if (params.provider_type === "firebase") {
    const [r1, r3] = await Promise.allSettled([
      fetchThirdPartyAuthList(ctx, params.ref),
      fetchAuthConfig(ctx, params.ref),
    ]);
    if (r1.status === "rejected") throw r1.reason;
    if (r3.status === "rejected") throw r3.reason;
    return { tpaList: r1.value, oidcList: [], authConfig: r3.value };
  } else {
    const [r2, r3] = await Promise.allSettled([
      fetchCustomOAuthProviders(ctx),
      fetchAuthConfig(ctx, params.ref),
    ]);
    if (r2.status === "rejected") throw r2.reason;
    if (r3.status === "rejected") throw r3.reason;
    return { tpaList: [], oidcList: r2.value, authConfig: r3.value };
  }
}

async function fetchEnrichmentData(
  ctx: ToolContext<SupabaseProvider>,
  params: TpaSetupVerificationParams,
): Promise<{ tpaDetail: ThirdPartyAuthDetail | null; oidcDetail: CustomOAuthProviderDetail | null; auditLogs: AuditLogEntry[] }> {
  if (params.provider_type === "firebase" && params.provider_id) {
    const [r4, r6] = await Promise.allSettled([
      fetchThirdPartyAuthDetail(ctx, params.ref, params.provider_id),
      fetchAuditLogs(ctx),
    ]);
    return {
      tpaDetail: r4.status === "fulfilled" ? r4.value : null,
      oidcDetail: null,
      auditLogs: r6.status === "fulfilled" ? (r6.value ?? []) : [],
    };
  } else if (params.provider_type === "oidc" && params.provider_id) {
    const [r5, r6] = await Promise.allSettled([
      fetchCustomOAuthProviderDetail(ctx, params.provider_id),
      fetchAuditLogs(ctx),
    ]);
    return {
      tpaDetail: null,
      oidcDetail: r5.status === "fulfilled" ? r5.value : null,
      auditLogs: r6.status === "fulfilled" ? (r6.value ?? []) : [],
    };
  } else {
    const [r6] = await Promise.allSettled([fetchAuditLogs(ctx)]);
    return {
      tpaDetail: null,
      oidcDetail: null,
      auditLogs: r6.status === "fulfilled" ? (r6.value ?? []) : [],
    };
  }
}

// ─── Transformation helpers ───────────────────────────────────────

function computeConflictCheck(
  tpaList: ThirdPartyAuthEntry[],
  oidcList: CustomOAuthProviderEntry[],
  params: TpaSetupVerificationParams,
): ConflictResult {
  if (!params.provider_name) return { items: [], count: 0 };

  if (params.provider_type === "firebase") {
    const matches = tpaList.filter(
      (e) => e.name.toLowerCase() === params.provider_name!.toLowerCase(),
    );
    return {
      items: matches.map((e) => ({ id_or_identifier: e.id, name: e.name, type: e.type, created_at: e.created_at })),
      count: matches.length,
    };
  }

  const matches = oidcList.filter(
    (e) =>
      e.identifier === params.provider_id ||
      e.name.toLowerCase() === params.provider_name!.toLowerCase(),
  );
  return {
    items: matches.map((e) => ({ id_or_identifier: e.identifier, name: e.name, type: e.type, created_at: e.created_at })),
    count: matches.length,
  };
}

function extractConfigCompatibility(
  authConfig: AuthConfigResponse,
  providerType: string,
): ConfigCompatibility {
  const jwt_exp = (authConfig.jwt_exp as number) ?? 0;
  const site_url = (authConfig.site_url as string) ?? "";
  const additional_redirect_urls = (authConfig.additional_redirect_urls as string[]) ?? [];

  if (providerType === "firebase") {
    return { jwt_exp, site_url, additional_redirect_urls, firebase_compatible: jwt_exp > 0 };
  }

  const enabledProviders: string[] = [];
  for (const [key, value] of Object.entries(authConfig)) {
    if (/^external_.*_enabled$/.test(key) && value === true) {
      enabledProviders.push(key.replace(/^external_/, "").replace(/_enabled$/, ""));
    }
  }
  return {
    jwt_exp,
    site_url,
    additional_redirect_urls,
    oidc_compatible: enabledProviders.length > 0,
    enabled_external_providers: enabledProviders,
  };
}

function extractCredentialVerification(
  tpaDetail: ThirdPartyAuthDetail | null,
  oidcDetail: CustomOAuthProviderDetail | null,
  params: TpaSetupVerificationParams,
): CredentialVerification {
  if (!params.provider_id) {
    return { status: "SKIPPED", reason: "No provider_id provided — post-creation verification not requested", credential_complete: null };
  }

  if (params.provider_type === "firebase") {
    if (!tpaDetail) {
      return { status: "NOT_FOUND", reason: `ThirdPartyAuth record not found for provider_id ${params.provider_id}`, credential_complete: false };
    }
    const fc = tpaDetail.firebase_config;
    const credential_complete = !!(fc?.project_id && fc?.service_account_email && fc?.audience && fc?.issuer);
    return {
      status: "VERIFIED",
      fields: { project_id: fc?.project_id ?? null, service_account_email: fc?.service_account_email ?? null, audience: fc?.audience ?? null, issuer: fc?.issuer ?? null },
      credential_complete,
    };
  }

  if (!oidcDetail) {
    return { status: "NOT_FOUND", reason: `CustomOAuthProvider record not found for identifier ${params.provider_id}`, credential_complete: false };
  }
  const credential_complete = !!(oidcDetail.discovery_url && oidcDetail.client_id && oidcDetail.client_secret_set === true);
  return {
    status: "VERIFIED",
    fields: { discovery_url: oidcDetail.discovery_url ?? null, client_id: oidcDetail.client_id ?? null, client_secret_set: oidcDetail.client_secret_set, metadata_url: oidcDetail.metadata_url ?? null },
    credential_complete,
  };
}

function filterAuditEvents(
  auditLogs: AuditLogEntry[],
  params: TpaSetupVerificationParams,
): AuthEvents {
  if (!auditLogs || auditLogs.length === 0) {
    return { count: 0, events: [], audit_check_status: "NO_EVENTS" };
  }

  const lookbackHours = params.audit_lookback_hours ?? 24;
  const cutoffTime = new Date(Date.now() - lookbackHours * 3600 * 1000).toISOString();
  let filtered = auditLogs.filter((e) => e.created_at >= cutoffTime);

  if (params.provider_type === "firebase") {
    filtered = filtered.filter((e) => {
      const a = e.action.toLowerCase();
      return a.includes("token") || a.includes("third_party") || a.includes("jwt_passthrough");
    });
  } else {
    filtered = filtered.filter((e) => {
      const a = e.action.toLowerCase();
      return a.includes("token") || a.includes("oauth") || a.includes("callback");
    });
  }

  return {
    count: filtered.length,
    events: filtered.slice(0, 10),
    audit_check_status: filtered.length > 0 ? "EVENTS_FOUND" : "NO_MATCHING_EVENTS",
  };
}

function computeVerificationReport(
  conflicting: ConflictResult,
  config: ConfigCompatibility,
  credentials: CredentialVerification,
  authEvts: AuthEvents,
  params: TpaSetupVerificationParams,
): VerificationReport {
  const conflict_check_passed = conflicting.count === 0;
  const config_check_passed =
    params.provider_type === "firebase"
      ? config.firebase_compatible === true
      : config.oidc_compatible === true;
  const credential_check_passed =
    credentials.status === "SKIPPED" ||
    (credentials.status === "VERIFIED" && credentials.credential_complete === true);
  const audit_check_passed = !params.provider_id || authEvts.count > 0;
  const overall_verdict =
    conflict_check_passed && config_check_passed && credential_check_passed && audit_check_passed
      ? "READY"
      : "NOT_READY";

  return {
    verdict: overall_verdict,
    provider_type: params.provider_type,
    provider_name: params.provider_name ?? null,
    checks: {
      conflict: { passed: conflict_check_passed, conflicting_count: conflicting.count, conflicting_providers: conflicting.items },
      config: { passed: config_check_passed, details: config },
      credentials: { passed: credential_check_passed, details: credentials },
      audit: { passed: audit_check_passed, event_count: authEvts.count, audit_check_status: authEvts.audit_check_status },
    },
  };
}

// ─── Output builders ─────────────────────────────────────────────

function buildVerificationSummary(report: VerificationReport): string {
  const c = report.checks;
  const lines = [
    `## Verification Summary`,
    `Verdict: ${report.verdict}`,
    `Provider Type: ${report.provider_type}`,
    `Provider Name: ${report.provider_name ?? "(not specified)"}`,
    ``,
    `Conflict Check: ${c.conflict.passed ? "PASS" : "FAIL"} (${c.conflict.conflicting_count} conflict(s))`,
    `Config Check: ${c.config.passed ? "PASS" : "FAIL"}`,
    `Credentials Check: ${c.credentials.passed ? "PASS" : "FAIL"}`,
    `Audit Check: ${c.audit.passed ? "PASS" : "FAIL"} (${c.audit.event_count} event(s))`,
  ];
  return lines.join("\n");
}

function buildConflictTable(conflicting: ConflictResult, maxResults: number): string {
  const header = `## Conflict Check`;
  if (conflicting.count === 0) return `${header}\nNo conflicts detected.`;
  const shown = conflicting.items.slice(0, maxResults);
  const headers = ["Provider Name", "Type", "ID / Identifier", "Created At", "Status"];
  const rows: Record<string, string>[] = shown.map((p) => ({
    "Provider Name": p.name,
    "Type": p.type,
    "ID / Identifier": p.id_or_identifier,
    "Created At": p.created_at,
    "Status": "CONFLICT",
  }));
  return `${header}\n${formatCSV(headers, rows)}`;
}

function buildConfigSection(config: ConfigCompatibility, providerType: string): string {
  const lines = [`## AuthConfig Compatibility`, `JWT Expiry: ${config.jwt_exp}`, `Site URL: ${config.site_url || "(not set)"}`];
  if (config.additional_redirect_urls && config.additional_redirect_urls.length > 0) {
    lines.push(`Redirect URLs: ${config.additional_redirect_urls.join(", ")}`);
  }
  if (providerType === "firebase") {
    lines.push(`Firebase Compatible: ${config.firebase_compatible ? "Yes" : "No"}`);
  } else {
    lines.push(`OIDC Compatible: ${config.oidc_compatible ? "Yes" : "No"}`);
    if (config.enabled_external_providers && config.enabled_external_providers.length > 0) {
      lines.push(`Enabled External Providers: ${config.enabled_external_providers.join(", ")}`);
    }
  }
  return lines.join("\n");
}

function buildCredentialSection(cred: CredentialVerification): string {
  const lines = [`## Provider Record Verification`, `Status: ${cred.status}`];
  if (cred.reason) lines.push(`Reason: ${cred.reason}`);
  if (cred.credential_complete !== null) {
    lines.push(`Credential Complete: ${cred.credential_complete ? "Yes" : "No"}`);
  }
  if (cred.fields) {
    for (const [key, val] of Object.entries(cred.fields)) {
      lines.push(`${key}: ${val === null ? "(null)" : String(val)}`);
    }
  }
  return lines.join("\n");
}

function buildAuditTable(events: AuditLogEntry[]): string {
  const header = `## Audit Log Events`;
  if (events.length === 0) return `${header}\nNo matching audit events found.`;
  const headers = ["Timestamp", "Action", "IP Address", "Actor"];
  const rows: Record<string, string>[] = events.map((e) => ({
    "Timestamp": e.created_at,
    "Action": e.action,
    "IP Address": e.ip_address,
    "Actor": e.actor_name,
  }));
  return `${header}\n${formatCSV(headers, rows)}`;
}

function buildHints(
  report: VerificationReport,
  conflicting: ConflictResult,
  config: ConfigCompatibility,
  cred: CredentialVerification,
  authEvts: AuthEvents,
  params: TpaSetupVerificationParams,
): string[] {
  const hints: string[] = [
    "Firebase mode (provider_type='firebase') checks ThirdPartyAuth integrations at /v1/projects/{ref}/config/auth/third-party-auth; OIDC mode (provider_type='oidc') checks CustomOAuthProvider registrations at /auth/admin/custom-providers — these are distinct registries and do not share records.",
    "Post-creation verification requires the provider_id parameter (TPA UUID for firebase mode, string identifier for oidc mode); omitting provider_id skips both credential field validation and audit log confirmation steps.",
    "Audit log events at /auth/admin/audit are filtered client-side by audit_lookback_hours (default 24h); no server-side time-range filter is available on this endpoint.",
    "AuthConfig compatibility check validates jwt_exp > 0 for Firebase mode and presence of at least one enabled external provider flag for OIDC mode — it does not validate the provider credentials themselves.",
  ];

  if (conflicting.count > 0) {
    hints.push(`${conflicting.count} existing provider(s) found matching name '${params.provider_name}' — resolve naming conflict before registering the new provider to avoid duplicate entries`);
  }
  if (!report.checks.config.passed && params.provider_type === "firebase") {
    hints.push("AuthConfig jwt_exp is 0 or missing — Firebase JWT passthrough requires a non-zero JWT expiry setting in the project auth configuration");
  }
  if (!report.checks.config.passed && params.provider_type === "oidc") {
    hints.push("No external OAuth providers are enabled in AuthConfig — enable at least one external provider setting before registering a CustomOAuthProvider or it will not surface to users");
  }
  if (cred.status === "NOT_FOUND") {
    hints.push(`Provider record not found for provider_id '${params.provider_id}' — verify the ID is correct, or re-run provider creation if the registration failed silently`);
  }
  if (cred.status === "VERIFIED" && cred.credential_complete === false) {
    hints.push("One or more required credential fields are null or empty in the registered provider record — re-register the provider to ensure all configuration fields are stored correctly before migration cutover");
  }
  if (authEvts.count === 0 && params.provider_id) {
    const lookback = params.audit_lookback_hours ?? 24;
    hints.push(`No matching authentication events detected in the past ${lookback}h — the integration may not have processed any logins yet; test with a real user account to confirm end-to-end flow before committing to migration cutover`);
  }

  void config;
  return hints;
}

// ─── Handler ──────────────────────────────────────────────────────

export const tpaSetupVerificationHandler= async (rawParams: Record<string, unknown>, ctx: ToolContext<SupabaseProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as TpaSetupVerificationParams;

  if (params.provider_type !== "firebase" && params.provider_type !== "oidc") {
    throw noDataError("AuthProvider", `provider_type '${params.provider_type}'`);
  }

  // Step 1: Fetch
  const critical = await fetchCriticalData(ctx, params);
  const enrichment = await fetchEnrichmentData(ctx, params);

  // Step 2: Transform (t1–t5)
  const conflicting = computeConflictCheck(critical.tpaList, critical.oidcList, params);
  const configCompat = extractConfigCompatibility(critical.authConfig, params.provider_type);
  const credVerification = extractCredentialVerification(enrichment.tpaDetail, enrichment.oidcDetail, params);
  const authEvts = filterAuditEvents(enrichment.auditLogs, params);
  const report = computeVerificationReport(conflicting, configCompat, credVerification, authEvts, params);

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const contextLine = `TPA setup verification for project ${params.ref} — ${params.provider_type} mode — provider: ${params.provider_name ?? "(none)"}`;

  const sections = [
    contextLine,
    buildVerificationSummary(report),
    buildConflictTable(conflicting, maxResults),
    buildConfigSection(configCompat, params.provider_type),
    buildCredentialSection(credVerification),
    buildAuditTable(enrichment.auditLogs.slice(0, maxResults)),
  ];
  const content = sections.filter(Boolean).join("\n\n");

  const totalItems = conflicting.count + authEvts.count;
  const shownItems = Math.min(conflicting.items.length, maxResults) + Math.min(authEvts.events.length, maxResults);
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, totalItems, shownItems, 0);

  // Step 4: Hints
  const hints = buildHints(report, conflicting, configCompat, credVerification, authEvts, params);

  return { content: trimmed, hints, pagination };
};

void TpaSetupVerificationInput;
