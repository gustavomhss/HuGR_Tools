import type { ToolContext } from "@hugr/kernel/tool";
import type { ToolResult } from "../../types/index.js";
import type { SupabaseProvider } from "../../adapter/client.js";
import { OidcProviderMigrationInput } from "./schema.js";
import type {
  OidcProviderMigrationParams,
  CustomOAuthProviderSummary,
  CustomOAuthProviderDetail,
  SsoProviderItem,
  SsoProviderDetail,
  OidcBlueprint,
  ConflictAssessment,
  ConflictingProvider,
  Verification,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/supabase-output.js";
import { noDataError } from "../../adapter/supabase-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────
// Uses GoTrue Admin API: GET /admin/custom-providers

function requireGotrue(ctx: ToolContext<SupabaseProvider>): void {
  if (!ctx.provider.gotrue) {
    throw noDataError(
      "CustomOAuthProviders",
      "OIDC provider migration requires the GoTrue Admin API. Set SUPABASE_PROJECT_REF and SUPABASE_SERVICE_ROLE_KEY environment variables.",
    );
  }
}

async function fetchCustomProviders(ctx: ToolContext<SupabaseProvider>): Promise<unknown> {
  requireGotrue(ctx);
  // GoTrue /admin/custom-providers returns { providers: [...] }
  return ctx.provider.gotrue!.get<unknown>("/admin/custom-providers");
}

async function fetchCustomProviderDetail(
  ctx: ToolContext<SupabaseProvider>,
  identifier: string,
): Promise<CustomOAuthProviderDetail> {
  requireGotrue(ctx);
  return ctx.provider.gotrue!.get<CustomOAuthProviderDetail>(`/admin/custom-providers/${identifier}`);
}

async function fetchSsoProviders(ctx: ToolContext<SupabaseProvider>, projectRef: string): Promise<unknown> {
  return ctx.provider.supabase.get<unknown>(
    `/v1/projects/${projectRef}/config/auth/sso/providers`,
  );
}

async function fetchSsoProviderDetail(
  ctx: ToolContext<SupabaseProvider>,
  projectRef: string,
  providerId: string,
): Promise<SsoProviderDetail | null> {
  try {
    return await ctx.provider.supabase.get<SsoProviderDetail>(
      `/v1/projects/${projectRef}/config/auth/sso/providers/${providerId}`,
    );
  } catch {
    return null;
  }
}

// ─── Derive / Compute helpers ─────────────────────────────────────

function buildOidcBlueprint(detail: CustomOAuthProviderDetail): OidcBlueprint {
  const secret = detail.client_secret ?? null;
  return {
    identifier: detail.identifier,
    name: detail.name ?? detail.identifier,
    type: detail.type,
    enabled: detail.enabled,
    oidc_discovery_url: detail.oidc_discovery_url ?? null,
    client_id: detail.client_id ?? null,
    client_secret_masked: secret ? `***${secret.slice(-4)}` : null,
    redirect_uris: Array.isArray(detail.redirect_uris) ? detail.redirect_uris : [],
    scopes: Array.isArray(detail.scopes) ? detail.scopes : [],
    created_at: detail.created_at ?? null,
  };
}

function computeConflictAssessment(
  customerDomain: string,
  allProviders: SsoProviderItem[],
  conflicting: SsoProviderItem[],
): ConflictAssessment {
  return {
    customer_domain: customerDomain,
    total_sso_providers: allProviders.length,
    has_conflict: conflicting.length > 0,
    conflict_count: conflicting.length,
    conflicting_providers: conflicting.map<ConflictingProvider>((p) => ({
      id: p.id,
      type: p.type,
      enabled: p.enabled,
      domain: p.domain,
      created_at: p.created_at,
    })),
    safe_to_create: conflicting.length === 0,
  };
}

function computeVerification(
  detail: SsoProviderDetail,
  customerDomain: string,
  blueprint: OidcBlueprint,
): Verification {
  const oidcIssuer = detail.oidc?.issuer ?? null;
  const oidcClientId = detail.oidc?.client_id ?? null;
  const domainMatches = detail.domain === customerDomain;
  const issuerMatches = oidcIssuer === blueprint.oidc_discovery_url;
  const clientIdMatches = oidcClientId === blueprint.client_id;
  const redirectUrisPresent =
    Array.isArray(detail.oidc?.redirect_uris) &&
    (detail.oidc?.redirect_uris?.length ?? 0) > 0;
  return {
    provider_id: detail.id,
    enabled: detail.enabled,
    domain: detail.domain,
    domain_matches: domainMatches,
    oidc_issuer: oidcIssuer,
    oidc_client_id: oidcClientId,
    oidc_issuer_matches: issuerMatches,
    oidc_client_id_matches: clientIdMatches,
    redirect_uris_present: redirectUrisPresent,
    all_settings_match: domainMatches && issuerMatches && clientIdMatches && detail.enabled === true,
  };
}

// ─── Format helpers ───────────────────────────────────────────────

function formatBlueprintSection(bp: OidcBlueprint): string {
  return [
    "## OIDC Configuration Blueprint",
    `identifier: ${bp.identifier}`,
    `name: ${bp.name}`,
    `type: ${bp.type}`,
    `enabled: ${String(bp.enabled)}`,
    `oidc_discovery_url: ${bp.oidc_discovery_url ?? "null"}`,
    `client_id: ${bp.client_id ?? "null"}`,
    `client_secret_masked: ${bp.client_secret_masked ?? "null"}`,
    `redirect_uris: ${bp.redirect_uris.length > 0 ? bp.redirect_uris.join(", ") : "none"}`,
    `scopes: ${bp.scopes.length > 0 ? bp.scopes.join(", ") : "none"}`,
    `created_at: ${bp.created_at ?? "null"}`,
  ].join("\n");
}

function formatInventorySection(providers: SsoProviderItem[]): string {
  const title = "## SSO Provider Inventory (Domain Conflict Check)";
  if (providers.length === 0) {
    return `${title}\nNo SSO providers configured.`;
  }
  const headers = ["Provider ID", "Type", "Domain", "Enabled", "Created At"];
  const rows: Record<string, string>[] = providers.map((p) => ({
    "Provider ID": p.id,
    "Type": p.type,
    "Domain": String(p.domain),
    "Enabled": String(p.enabled),
    "Created At": p.created_at,
  }));
  return `${title}\n${formatCSV(headers, rows)}`;
}

function formatConflictSection(assessment: ConflictAssessment): string {
  const lines = [
    "## Domain Conflict Assessment",
    `customer_domain: ${assessment.customer_domain}`,
    `total_sso_providers: ${String(assessment.total_sso_providers)}`,
    `has_conflict: ${String(assessment.has_conflict)}`,
    `conflict_count: ${String(assessment.conflict_count)}`,
    `safe_to_create: ${String(assessment.safe_to_create)}`,
  ];
  for (const cp of assessment.conflicting_providers) {
    lines.push(`  conflict: ${cp.id} (${cp.type}, domain: ${cp.domain}, enabled: ${String(cp.enabled)})`);
  }
  return lines.join("\n");
}

function formatVerificationSection(verification: Verification | null): string {
  const title = "## Post-Creation Verification";
  if (verification === null) {
    return `${title}\n(skipped — new_sso_provider_id not provided or provider not found)`;
  }
  return [
    title,
    `provider_id: ${verification.provider_id}`,
    `enabled: ${String(verification.enabled)}`,
    `domain: ${verification.domain}`,
    `domain_matches: ${String(verification.domain_matches)}`,
    `oidc_issuer: ${verification.oidc_issuer ?? "null"}`,
    `oidc_client_id: ${verification.oidc_client_id ?? "null"}`,
    `oidc_issuer_matches: ${String(verification.oidc_issuer_matches)}`,
    `oidc_client_id_matches: ${String(verification.oidc_client_id_matches)}`,
    `redirect_uris_present: ${String(verification.redirect_uris_present)}`,
    `all_settings_match: ${String(verification.all_settings_match)}`,
  ].join("\n");
}

function buildHints(
  params: OidcProviderMigrationParams,
  assessment: ConflictAssessment,
  verification: Verification | null,
): string[] {
  const hints: string[] = [
    "The oidc_discovery_url from the CustomOAuthProvider maps to the 'issuer' field in the native SsoProvider OIDC config. Ensure these values match exactly when creating the native provider.",
    "The client_id from the CustomOAuthProvider maps directly to the 'oidc.client_id' field in the new native SsoProvider. A mismatch here will cause OIDC token validation to fail.",
    "After running this tool for pre-migration assessment (without new_sso_provider_id), create the native SsoProvider with the extracted blueprint settings, then invoke this tool again with new_sso_provider_id to verify post-creation configuration parity before enabling the 7-day parallel-run window.",
    "CustomOAuthProvider client_secret is masked in the output (last 4 characters visible). Retrieve the full secret from the original configuration before creating the native SsoProvider.",
    "SsoProvider domain field may be a string or an array of strings depending on provider configuration. Both cases are handled transparently in domain conflict matching.",
  ];
  if (assessment.has_conflict) {
    hints.push(
      `Domain '${params.customer_domain}' already has ${assessment.conflict_count} existing SsoProvider(s) mapped to it. Creating another provider for this domain may cause ambiguous user routing. Resolve conflicts by reviewing or removing the conflicting providers before proceeding with migration.`,
    );
  }
  if (params.new_sso_provider_id == null) {
    hints.push(
      `Post-creation verification skipped — new_sso_provider_id not provided. After manually creating the native SsoProvider with the blueprint settings above, invoke this tool again with new_sso_provider_id set to the new provider's UUID.`,
    );
  }
  if (verification !== null && !verification.all_settings_match) {
    hints.push(
      `OIDC settings mismatch detected on new SsoProvider ${params.new_sso_provider_id}. Mismatched fields: domain_matches=${String(verification.domain_matches)}, oidc_issuer_matches=${String(verification.oidc_issuer_matches)}, oidc_client_id_matches=${String(verification.oidc_client_id_matches)}. Correct the divergent settings before enabling the parallel validation window.`,
    );
  }
  if (verification !== null && !verification.enabled) {
    hints.push(
      `New SsoProvider ${params.new_sso_provider_id} is currently disabled. Enable it before starting the 7-day parallel-run window to allow enterprise users to authenticate via the native OIDC integration.`,
    );
  }
  if (verification !== null && verification.all_settings_match) {
    hints.push(
      `All OIDC settings on new SsoProvider ${params.new_sso_provider_id} match the original CustomOAuthProvider blueprint exactly. Safe to begin the 7-day parallel validation window.`,
    );
  }
  return hints;
}

// ─── Handler ──────────────────────────────────────────────────────

export const oidcProviderMigrationHandler= async (rawParams: Record<string, unknown>, ctx: ToolContext<SupabaseProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as OidcProviderMigrationParams;

  // Step 1: c1 — List CustomOAuthProviders
  const c1Raw = await fetchCustomProviders(ctx);
  const allCustomProviders: CustomOAuthProviderSummary[] = Array.isArray(c1Raw)
    ? (c1Raw as CustomOAuthProviderSummary[])
    : ((c1Raw as { providers?: CustomOAuthProviderSummary[]; data?: CustomOAuthProviderSummary[] }).providers
      ?? (c1Raw as { data?: CustomOAuthProviderSummary[] }).data
      ?? []);

  // t1: Find target provider or throw
  const targetProvider = allCustomProviders.find(
    (p) => p.identifier === params.custom_provider_identifier,
  );
  if (!targetProvider) {
    const available = allCustomProviders.map((p) => p.identifier).join(", ");
    throw noDataError(
      "CustomOAuthProvider",
      `identifier "${params.custom_provider_identifier}" not found. Available identifiers: ${available}`,
    );
  }

  // Step 2: c2 — Get CustomOAuthProvider detail
  const providerDetail = await fetchCustomProviderDetail(ctx, params.custom_provider_identifier);
  const oidcBlueprint = buildOidcBlueprint(providerDetail); // t2

  // Step 3: c3 — List SsoProviders
  const c3Raw = await fetchSsoProviders(ctx, params.project_ref);
  const allSsoProviders: SsoProviderItem[] = Array.isArray(c3Raw)
    ? (c3Raw as SsoProviderItem[])
    : ((c3Raw as { items?: SsoProviderItem[] }).items ?? []);

  // t3: Filter conflicting providers
  const conflictingProviders = allSsoProviders.filter((p) => {
    return (
      p.domain === params.customer_domain ||
      (Array.isArray(p.domain) && (p.domain as unknown as string[]).includes(params.customer_domain))
    );
  });

  // t4: Compute conflict assessment
  const conflictAssessment = computeConflictAssessment(
    params.customer_domain,
    allSsoProviders,
    conflictingProviders,
  );

  // Step 4: c4 (optional) — Get new SsoProvider for verification
  let verification: Verification | null = null;
  if (params.new_sso_provider_id != null) {
    const ssoDetail = await fetchSsoProviderDetail(
      ctx,
      params.project_ref,
      params.new_sso_provider_id,
    );
    if (ssoDetail !== null) {
      verification = computeVerification(ssoDetail, params.customer_domain, oidcBlueprint); // t5
    }
  }

  // t6: Determine phase
  const phase = params.new_sso_provider_id != null ? "post_creation" : "pre_migration";

  // Step 5: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = allSsoProviders.length;
  const shownProviders = allSsoProviders.slice(0, maxResults);

  const contextLine =
    `OIDC migration: '${params.custom_provider_identifier}' → native SSO for domain '${params.customer_domain}' on project '${params.project_ref}' — ${conflictAssessment.total_sso_providers} existing SSO providers, conflict: ${String(conflictAssessment.has_conflict)}, phase: ${phase}`;

  const content = [
    contextLine,
    formatBlueprintSection(oidcBlueprint),
    formatInventorySection(shownProviders),
    formatConflictSection(conflictAssessment),
    formatVerificationSection(verification),
  ].join("\n\n");

  const { content: trimmed, pagination } = enforceTokenBudget(
    content,
    budget,
    total === 0 ? 1 : total,
    shownProviders.length === 0 ? 1 : shownProviders.length,
    0,
  );

  // Step 6: Build hints
  const hints = buildHints(params, conflictAssessment, verification);

  return { content: trimmed, hints, pagination };
};

void OidcProviderMigrationInput;
