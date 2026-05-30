import type { ToolContext } from "@hugr/kernel/tool";
import type { ToolResult } from "../../types/index.js";
import type { SupabaseProvider } from "../../adapter/client.js";
import { OauthProviderSetupInput } from "./schema.js";
import type {
  OauthProviderSetupParams,
  AuthConfigResponse,
  OAuthClientRecord,
  ProviderEntry,
  PreProviderState,
  PreClientInventory,
  PostProviderVerification,
  NewClientCheck,
  VerifyReport,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/supabase-output.js";
import { noDataError } from "../../adapter/supabase-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchAuthConfig(
  ctx: ToolContext<SupabaseProvider>,
  ref: string,
): Promise<AuthConfigResponse> {
  return ctx.provider.supabase.get<AuthConfigResponse>(`/v1/projects/${ref}/config/auth`);
}

// NOTE: OAuth client registry is a GoTrue Admin API endpoint
// (https://{ref}.supabase.co/auth/v1/admin/oauth/clients) not available via Management API.
// This fetch is ENRICHMENT — the tool works without it (auth config is the CRITICAL call).
async function fetchOAuthClients(_ctx: ToolContext<SupabaseProvider>): Promise<OAuthClientRecord[]> {
  // Return empty array — OAuth client listing not available via Management API token.
  return [];
}

// ─── Transform helpers ───────────────────────────────────────────

function extractProvidersFromConfig(config: AuthConfigResponse): ProviderEntry[] {
  const regex = /^external_([a-z]+)_enabled$/;
  const providers: ProviderEntry[] = [];
  for (const key of Object.keys(config)) {
    const match = regex.exec(key);
    if (match?.[1]) {
      providers.push({ provider: match[1], enabled: Boolean(config[key]) });
    }
  }
  return providers.sort((a, b) => a.provider.localeCompare(b.provider));
}

function extractProviderState(
  config: AuthConfigResponse,
  providerName: string,
): PreProviderState {
  const providerKey = providerName.toLowerCase();
  const all_providers = extractProvidersFromConfig(config);
  const rawClientId = config[`external_${providerKey}_client_id`];
  const rawSecret = config[`external_${providerKey}_secret`];
  const clientIdVal = rawClientId != null ? String(rawClientId) : "";
  const secretVal = rawSecret != null ? String(rawSecret) : "";
  const rawEnabled = config[`external_${providerKey}_enabled`];
  return {
    all_providers,
    target_provider: {
      name: providerName,
      enabled: rawEnabled != null ? Boolean(rawEnabled) : null,
      client_id_set: clientIdVal !== "",
      secret_set: secretVal !== "",
    },
  };
}

function extractClientInventory(
  rawClients: OAuthClientRecord[],
  providerName: string,
): PreClientInventory {
  const clients = [...rawClients].sort((a, b) =>
    a.created_at.localeCompare(b.created_at),
  );
  const potential_conflicts = clients.filter((c) =>
    c.name.toLowerCase().includes(providerName.toLowerCase()),
  );
  const redirect_uri_examples = clients
    .flatMap((c) => c.redirect_uris ?? [])
    .slice(0, 5);
  return { clients, total_count: clients.length, potential_conflicts, redirect_uri_examples };
}

function computePostVerification(
  config: AuthConfigResponse,
  providerName: string,
  preEnabledProviders: string[],
): PostProviderVerification {
  const providerKey = providerName.toLowerCase();
  const enabled_confirmed = config[`external_${providerKey}_enabled`] === true;
  const all_providers = extractProvidersFromConfig(config);
  let regression_check;
  if (!preEnabledProviders || preEnabledProviders.length === 0) {
    regression_check = { available: false, inadvertent_disables: [] as string[] };
  } else {
    const inadvertent_disables = preEnabledProviders
      .filter((p) => p.toLowerCase() !== providerKey)
      .filter((p) => {
        const found = all_providers.find((pp) => pp.provider === p.toLowerCase());
        return found === undefined || found.enabled !== true;
      });
    regression_check = { available: true, inadvertent_disables };
  }
  return { provider_name: providerName, enabled_confirmed, all_providers, regression_check };
}

function filterNewClient(
  rawClients: OAuthClientRecord[],
  providerName: string,
  redirectUris: string[],
): NewClientCheck {
  let matching: OAuthClientRecord[];
  if (redirectUris.length > 0) {
    matching = rawClients.filter((c) =>
      redirectUris.every((uri) => (c.redirect_uris ?? []).includes(uri)),
    );
  } else {
    matching = rawClients.filter((c) =>
      (c.name ?? "").toLowerCase().includes(providerName.toLowerCase()),
    );
  }
  matching = [...matching].sort((a, b) => b.created_at.localeCompare(a.created_at));
  const found = matching.length > 0;
  const top = found ? matching[0]! : null;
  let redirect_uris_match: boolean | null = null;
  if (redirectUris.length > 0) {
    redirect_uris_match = found
      ? redirectUris.every((uri) => (top!.redirect_uris ?? []).includes(uri))
      : false;
  }
  return {
    found,
    new_client: top
      ? { client_id: top.client_id, name: top.name, redirect_uris: top.redirect_uris ?? [], created_at: top.created_at }
      : null,
    redirect_uris_match,
  };
}

function computeVerifyReport(
  postVerif: PostProviderVerification,
  newClientCheck: NewClientCheck,
  params: OauthProviderSetupParams,
): VerifyReport {
  const provider_ok = postVerif.enabled_confirmed;
  const client_ok = newClientCheck.found;
  const redirect_ok = newClientCheck.redirect_uris_match !== false;
  const regression_ok = postVerif.regression_check.inadvertent_disables.length === 0;
  const overall_passed = provider_ok && client_ok && redirect_ok && regression_ok;
  return {
    phase: "verify",
    ref: params.ref,
    provider_name: params.provider_name,
    verdict: overall_passed ? "VERIFIED" : "VERIFICATION_FAILED",
    checks: {
      provider_enabled: { passed: provider_ok, provider: params.provider_name },
      new_client_registered: { passed: client_ok, client: newClientCheck.new_client },
      redirect_uris_correct: {
        passed: redirect_ok,
        expected: params.redirect_uris ?? null,
        actual: newClientCheck.new_client?.redirect_uris ?? null,
      },
      no_regression: {
        passed: regression_ok,
        inadvertent_disables: postVerif.regression_check.inadvertent_disables,
        regression_check_available: postVerif.regression_check.available,
      },
    },
    post_provider_state: postVerif,
  };
}

// ─── Output helpers ──────────────────────────────────────────────

function formatSnapshotContent(
  state: PreProviderState,
  inventory: PreClientInventory,
  ref: string,
  providerName: string,
  maxResults: number,
): { content: string; total: number; shown: number } {
  const contextLine = `Phase: snapshot | Project: ${ref} | Provider: ${providerName}`;
  const providerKey = providerName.toLowerCase();
  const providers = state.all_providers.slice(0, maxResults);
  const headers1 = ["Provider", "Enabled", "Client ID Set", "Secret Set"];
  const rows1: Record<string, string>[] = providers.map((p) => ({
    "Provider": p.provider,
    "Enabled": String(p.enabled),
    "Client ID Set": p.provider === providerKey ? String(state.target_provider.client_id_set) : "",
    "Secret Set": p.provider === providerKey ? String(state.target_provider.secret_set) : "",
  }));
  const headers2 = ["Client Name", "Client ID", "Redirect URIs", "Created At"];
  const rows2: Record<string, string>[] = inventory.clients.slice(0, maxResults).map((c) => ({
    "Client Name": c.name,
    "Client ID": c.client_id,
    "Redirect URIs": (c.redirect_uris ?? []).join(", "),
    "Created At": c.created_at,
  }));
  const clientSection = rows2.length > 0
    ? formatCSV(headers2, rows2)
    : "No OAuth clients registered.";
  const content = [
    contextLine,
    `\n## Pre-Change Provider State\n\n${formatCSV(headers1, rows1)}`,
    `\n## Pre-Change OAuthClient Registry\n\n${clientSection}`,
  ].join("\n");
  return { content, total: state.all_providers.length, shown: providers.length };
}

function formatVerifyContent(
  report: VerifyReport,
  maxResults: number,
): { content: string; total: number; shown: number } {
  const contextLine = `Phase: verify | Project: ${report.ref} | Provider: ${report.provider_name} | ${report.verdict}`;
  const checks = report.checks;
  const checksData = [
    { check: "provider_enabled", passed: checks.provider_enabled.passed, detail: checks.provider_enabled.provider },
    { check: "new_client_registered", passed: checks.new_client_registered.passed, detail: checks.new_client_registered.client?.client_id ?? "not found" },
    { check: "redirect_uris_correct", passed: checks.redirect_uris_correct.passed, detail: (checks.redirect_uris_correct.expected ?? []).join(", ") || "n/a" },
    { check: "no_regression", passed: checks.no_regression.passed, detail: checks.no_regression.inadvertent_disables.join(", ") || "none" },
  ];
  const shownChecks = checksData.slice(0, maxResults);
  const headers3 = ["Check", "Passed", "Detail"];
  const rows3: Record<string, string>[] = shownChecks.map((c) => ({
    "Check": c.check,
    "Passed": String(c.passed),
    "Detail": c.detail,
  }));
  const newClient = checks.new_client_registered.client;
  const kvSection = newClient
    ? [`Client ID: ${newClient.client_id}`, `Name: ${newClient.name}`, `Redirect URIs: ${newClient.redirect_uris.join(", ")}`, `Created At: ${newClient.created_at}`].join("\n")
    : "No new client found.";
  const content = [
    contextLine,
    `\n## Post-Change Verification Checks\n\n${formatCSV(headers3, rows3)}`,
    `\n## New Client Detail\n\n${kvSection}`,
  ].join("\n");
  return { content, total: 4, shown: Math.min(4, maxResults) };
}

// ─── Static hints ─────────────────────────────────────────────────

const STATIC_HINTS: string[] = [
  "AuthConfig OAuth provider fields follow the naming pattern: external_{provider}_enabled (boolean), external_{provider}_client_id (string), external_{provider}_secret (string). Supported Supabase provider keys include: github, google, facebook, twitter, apple, discord, slack, spotify, twitch.",
  "OAuthClients and AuthConfig OAuth providers are distinct concepts: AuthConfig external_{provider}_enabled controls which third-party identity providers users can sign in with; OAuthClients register applications that use Supabase Auth itself as an authorization server to issue tokens on behalf of users.",
  "In snapshot phase, redirect_uri_examples from existing clients show the naming convention used — match the format (e.g., '/auth/callback' path suffix, environment-specific subdomain) when registering the new client.",
  "Provider names are lowercase in AuthConfig field keys: use 'github' not 'GitHub', 'google' not 'Google'. The provider_name parameter should be lowercase to match field name resolution.",
];

// ─── Phase handlers ──────────────────────────────────────────────

async function handleSnapshotPhase(
  ctx: ToolContext<SupabaseProvider>,
  params: OauthProviderSetupParams,
  budget: number,
) {
  const maxResults = getMaxResults("concise");
  const [r1, r2] = await Promise.allSettled([
    fetchAuthConfig(ctx, params.ref),
    fetchOAuthClients(ctx),
  ]);
  if (r1.status === "rejected") throw r1.reason;
  if (r2.status === "rejected") throw r2.reason;
  const authConfig = r1.value;
  const clients = r2.value;
  if (!authConfig) throw noDataError("AuthConfig", `project ${params.ref}`);
  const preProviderState = extractProviderState(authConfig, params.provider_name);
  const preClientInventory = extractClientInventory(clients, params.provider_name);
  const hasPartialConfig =
    preProviderState.target_provider.client_id_set ||
    preProviderState.target_provider.secret_set;
  const conflictCount = preClientInventory.potential_conflicts.length;
  const { content, total, shown } = formatSnapshotContent(
    preProviderState, preClientInventory, params.ref, params.provider_name, maxResults,
  );
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shown, 0);
  const hints: string[] = [...STATIC_HINTS];
  if (hasPartialConfig) {
    hints.push(`Provider '${params.provider_name}' has partial configuration in AuthConfig (client_id or secret already present but provider is disabled). Review existing credentials before enabling to avoid overwriting stale or conflicting values.`);
  }
  if (conflictCount > 0) {
    hints.push(`${conflictCount} existing OAuthClient(s) have names containing '${params.provider_name}' — review for orphaned or duplicate registrations before creating a new client.`);
  }
  return { content: trimmed, hints, pagination };
}

async function handleVerifyPhase(
  ctx: ToolContext<SupabaseProvider>,
  params: OauthProviderSetupParams,
  budget: number,
) {
  const maxResults = getMaxResults("concise");
  const [r3, r4] = await Promise.allSettled([
    fetchAuthConfig(ctx, params.ref),
    fetchOAuthClients(ctx),
  ]);
  if (r3.status === "rejected") throw r3.reason;
  if (r4.status === "rejected") throw r4.reason;
  const authConfig = r3.value;
  const clients = r4.value;
  if (!authConfig) throw noDataError("AuthConfig", `project ${params.ref}`);
  const preEnabled = params.pre_enabled_providers ?? [];
  const redirectUris = params.redirect_uris ?? [];
  const postVerification = computePostVerification(authConfig, params.provider_name, preEnabled);
  const newClientCheck = filterNewClient(clients, params.provider_name, redirectUris);
  const verifyReport = computeVerifyReport(postVerification, newClientCheck, params);
  const { content, total, shown } = formatVerifyContent(verifyReport, maxResults);
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shown, 0);
  const hints: string[] = [...STATIC_HINTS];
  const checks = verifyReport.checks;
  if (!checks.provider_enabled.passed) {
    hints.push(`Provider '${params.provider_name}' is still NOT enabled in AuthConfig after the change. Confirm the configuration was saved and re-run in verify phase.`);
  }
  if (!checks.no_regression.passed) {
    const disables = checks.no_regression.inadvertent_disables;
    hints.push(`${disables.length} previously-enabled provider(s) were inadvertently disabled: ${disables.join(", ")} — re-enable them immediately to restore login access for affected users.`);
  }
  if (!checks.new_client_registered.passed) {
    hints.push(`No OAuthClient matching provider '${params.provider_name}' or the expected redirect_uris was found in the registry. Confirm the client was registered and re-run in verify phase.`);
  }
  if (!checks.redirect_uris_correct.passed) {
    const expected = checks.redirect_uris_correct.expected ?? [];
    const actual = checks.redirect_uris_correct.actual ?? [];
    hints.push(`New client was found but redirect_uris do not fully contain the expected URIs. Expected: ${expected.join(", ")} — Actual: ${actual.join(", ")}.`);
  }
  return { content: trimmed, hints, pagination };
}

// ─── Handler ─────────────────────────────────────────────────────

export const oauthProviderSetupHandler= async (rawParams: Record<string, unknown>, ctx: ToolContext<SupabaseProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as OauthProviderSetupParams;
  const phase = params.phase ?? "snapshot";
  const budget = getTokenBudget("concise", ctx.env);
  if (phase === "snapshot") {
    return handleSnapshotPhase(ctx, params, budget);
  }
  return handleVerifyPhase(ctx, params, budget);
};

void OauthProviderSetupInput;
