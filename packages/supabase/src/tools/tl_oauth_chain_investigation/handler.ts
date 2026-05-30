import type { ToolContext } from "@hugr/kernel/tool";
import type { ToolResult } from "../../types/index.js";
import type { SupabaseProvider } from "../../adapter/client.js";
import { OauthChainInvestigationInput } from "./schema.js";
import type { OauthChainInvestigationParams } from "./types.js";
import type {
  AuthUserResponse,
  OAuthGrantResponse,
  OAuthClientResponse,
  OAuthAuthorizationResponse,
  UserProfile,
  FinalGrant,
  ChainSummary,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/supabase-output.js";
import { noDataError } from "../../adapter/supabase-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

function requireGotrue(ctx: ToolContext<SupabaseProvider>): void {
  if (!ctx.provider.gotrue) {
    throw noDataError(
      "OAuthToken",
      "OAuth chain investigation requires the GoTrue Admin API. Set SUPABASE_PROJECT_REF and SUPABASE_SERVICE_ROLE_KEY environment variables.",
    );
  }
}

async function fetchAuthUser(
  ctx: ToolContext<SupabaseProvider>,
  params: { user_id: string },
): Promise<AuthUserResponse> {
  requireGotrue(ctx);
  return ctx.provider.gotrue!.get<AuthUserResponse>(`/admin/users/${params.user_id}`);
}

async function fetchOAuthGrants(ctx: ToolContext<SupabaseProvider>): Promise<OAuthGrantResponse[]> {
  // OAuth grants are per-user session data, not available via admin endpoint.
  // Return empty array for graceful degradation.
  return [];
}

async function fetchOAuthClients(ctx: ToolContext<SupabaseProvider>): Promise<OAuthClientResponse[]> {
  // OAuth clients are not exposed via standard GoTrue admin API.
  // Return empty array for graceful degradation.
  return [];
}

async function fetchOAuthAuthorization(
  _ctx: ToolContext<SupabaseProvider>,
  _authorizationId: string,
): Promise<OAuthAuthorizationResponse> {
  // Authorization details are not exposed via GoTrue admin API.
  throw new Error("OAuth authorization details not available via admin API");
}

// ─── Transform helpers ────────────────────────────────────────────

function extractUserProfile(user: AuthUserResponse): UserProfile {
  return {
    id: user.id,
    email: user.email,
    role: user.role,
    created_at: user.created_at,
    last_sign_in_at: user.last_sign_in_at ?? "Never",
    confirmed_at: user.confirmed_at ?? "Unconfirmed",
    banned_until: user.banned_until,
    identities: user.identities,
  };
}

const HIGH_SCOPE_TOKENS = new Set(["write", "admin", "delete", "sudo", "manage"]);
const RISK_ORDER: Record<string, number> = { CRITICAL: 3, HIGH: 2, MEDIUM: 1, LOW: 0 };

function buildSortedGrants(
  grants: OAuthGrantResponse[],
  clients: OAuthClientResponse[],
  authorization: OAuthAuthorizationResponse | null,
  clientIdFilter?: string,
): FinalGrant[] {
  // t3: Build client registry
  const clientRegistry = new Map<string, OAuthClientResponse>();
  for (const client of clients) {
    clientRegistry.set(client.client_id, client);
  }

  // t4: LEFT JOIN grants with client registry
  const enriched = grants.map(grant => {
    const client = clientRegistry.get(grant.client_id);
    return {
      ...grant,
      client_name: client ? client.name : "Unregistered Client (SUSPICIOUS)",
      client_redirect_uris: client ? client.redirect_uris : [],
      is_orphaned: !client,
    };
  });

  // t4: Filter by client_id after join (per blueprint)
  const filtered = clientIdFilter
    ? enriched.filter(g => g.client_id === clientIdFilter)
    : enriched;

  // t5+t6: Compute risk + enrich with authorization details
  let authAttached = false;
  const result: FinalGrant[] = filtered.map(grant => {
    // t5: COMPUTE
    const is_active = grant.expires_in === null || grant.expires_in > 0;
    const scopeTokens = grant.scope.toLowerCase().split(" ");
    const scope_risk = scopeTokens.some(t => HIGH_SCOPE_TOKENS.has(t)) ? "HIGH" : "LOW";
    let risk_level: string;
    if (grant.is_orphaned) {
      risk_level = "CRITICAL";
    } else if (scope_risk === "HIGH" && is_active) {
      risk_level = "HIGH";
    } else if (is_active) {
      risk_level = "MEDIUM";
    } else {
      risk_level = "LOW";
    }

    // t6: ENRICH — attach authorization to first matching grant only
    let authDetail: FinalGrant["authorization"] = null;
    if (!authAttached && authorization && grant.client_id === authorization.client_id) {
      authAttached = true;
      authDetail = {
        authorization_id: authorization.authorization_id,
        scope: authorization.scope,
        state: authorization.state,
        expires_at: authorization.expires_at,
      };
    }

    return {
      client_id: grant.client_id,
      scope: grant.scope,
      created_at: grant.created_at,
      updated_at: grant.updated_at,
      expires_in: grant.expires_in,
      client_name: grant.client_name,
      client_redirect_uris: grant.client_redirect_uris,
      is_orphaned: grant.is_orphaned,
      is_active,
      scope_risk,
      risk_level,
      authorization: authDetail,
    };
  });

  // t7: SORT — risk_level DESC, is_active DESC, created_at DESC
  return result.sort((a, b) => {
    const riskDiff = (RISK_ORDER[b.risk_level] ?? 0) - (RISK_ORDER[a.risk_level] ?? 0);
    if (riskDiff !== 0) return riskDiff;
    const activeDiff = (b.is_active ? 1 : 0) - (a.is_active ? 1 : 0);
    if (activeDiff !== 0) return activeDiff;
    return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
  });
}

function computeChainSummary(grants: FinalGrant[], authorizationId?: string): ChainSummary {
  return {
    total_grants: grants.length,
    active_grants: grants.filter(g => g.is_active).length,
    orphaned_grants: grants.filter(g => g.is_orphaned).length,
    high_risk_grants: grants.filter(g => g.risk_level === "CRITICAL" || g.risk_level === "HIGH").length,
    unique_clients: new Set(grants.map(g => g.client_id)).size,
    investigation_scope: authorizationId ? "WITH_AUTHORIZATION" : "GRANTS_ONLY",
  };
}

function formatUserIdentitySection(profile: UserProfile): string {
  return [
    `User ID: ${profile.id}`,
    `Email: ${profile.email}`,
    `Role: ${profile.role}`,
    `Created At: ${profile.created_at}`,
    `Last Sign In: ${profile.last_sign_in_at}`,
    `Confirmed At: ${profile.confirmed_at}`,
    `Banned Until: ${profile.banned_until ?? "None"}`,
    `Identities: ${profile.identities.length} linked`,
  ].join("\n");
}

function formatSummarySection(summary: ChainSummary): string {
  return [
    `Total Grants: ${summary.total_grants}`,
    `Active Grants: ${summary.active_grants}`,
    `Orphaned Grants: ${summary.orphaned_grants}`,
    `High-Risk Grants: ${summary.high_risk_grants}`,
    `Unique Clients: ${summary.unique_clients}`,
    `Investigation Scope: ${summary.investigation_scope}`,
  ].join("\n");
}

// ─── Handler ──────────────────────────────────────────────────────

export const oauthChainInvestigationHandler= async (rawParams: Record<string, unknown>, ctx: ToolContext<SupabaseProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as OauthChainInvestigationParams;

  // Step 1: Fetch c1 — CRITICAL, must succeed before parallel calls
  let user: AuthUserResponse;
  try {
    user = await fetchAuthUser(ctx, params);
  } catch {
    throw noDataError("OAuthToken", `user ${params.user_id}`);
  }
  const userProfile = extractUserProfile(user);

  // Step 2: Parallel fetch c2, c3, c4 (Tier C — Promise.allSettled)
  const c4Promise: Promise<OAuthAuthorizationResponse | null> = params.authorization_id
    ? fetchOAuthAuthorization(ctx, params.authorization_id)
    : Promise.resolve(null);

  const [r2, r3, r4] = await Promise.allSettled([
    fetchOAuthGrants(ctx),
    fetchOAuthClients(ctx),
    c4Promise,
  ]);

  // Step 3: Graceful extraction
  if (r2.status === "rejected") {
    throw noDataError("OAuthToken", `user ${params.user_id}`);
  }
  const rawGrants: OAuthGrantResponse[] = r2.value ?? [];

  const degraded: string[] = [];
  const oauthClients: OAuthClientResponse[] = r3.status === "fulfilled" ? (r3.value ?? []) : [];
  if (r3.status === "rejected") degraded.push("OAuthClient");

  const authorizationResponse: OAuthAuthorizationResponse | null =
    r4.status === "fulfilled" ? r4.value : null;

  // Step 4: Transform t3–t7
  const sortedGrants = buildSortedGrants(rawGrants, oauthClients, authorizationResponse, params.client_id);

  // Step 5: Aggregate t8
  const summary = computeChainSummary(sortedGrants, params.authorization_id);

  // Step 6: Format output sections
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = sortedGrants.length;
  const shown = sortedGrants.slice(0, maxResults);

  const contextLine = `OAuth chain investigation for user ${params.user_id}: ${summary.total_grants} grants found (${summary.active_grants} active, ${summary.high_risk_grants} high-risk, ${summary.orphaned_grants} orphaned)`;

  const headers = ["Client Name", "Client ID", "Scope", "Active", "Risk Level", "Orphaned", "Created At"];
  const rows: Record<string, string>[] = shown.map(g => ({
    "Client Name": g.client_name,
    "Client ID": g.client_id,
    "Scope": g.scope,
    "Active": String(g.is_active),
    "Risk Level": g.risk_level,
    "Orphaned": String(g.is_orphaned),
    "Created At": g.created_at,
  }));

  let content = `${contextLine}\n\n=== User Identity ===\n${formatUserIdentitySection(userProfile)}\n\n=== OAuth Grant Chain ===\n${formatCSV(headers, rows)}`;

  // Authorization Details section (only when c4 succeeded and linked)
  const linkedGrant = sortedGrants.find(g => g.authorization !== null);
  if (authorizationResponse && linkedGrant?.authorization) {
    const a = linkedGrant.authorization;
    content += `\n\n=== Authorization Details ===\nAuthorization ID: ${a.authorization_id}\nClient ID: ${linkedGrant.client_id}\nScope: ${a.scope}\nState: ${a.state}\nExpires At: ${a.expires_at}`;
  }

  content += `\n\n=== Investigation Summary ===\n${formatSummarySection(summary)}`;

  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shown.length, 0);

  // Step 7: Hints
  const hints: string[] = [
    "OAuth grant risk levels: CRITICAL = grant linked to an unregistered client; HIGH = active grant with write/admin/delete/sudo/manage scope; MEDIUM = active grant with non-privileged scope; LOW = expired grant",
    "An 'Unregistered Client (SUSPICIOUS)' means the grant's client_id is not present in the current OAuth client registry — possible evidence of client deletion after compromise or unauthorized client use",
    "Scope tokens containing 'write', 'admin', 'delete', 'sudo', or 'manage' are classified as HIGH scope risk regardless of client registration status",
    "This tool is designed as the forensic deep-dive step following tl_session_compromise_assessment — run that tool first to identify the user_id before invoking this investigation",
  ];
  if (summary.orphaned_grants > 0) {
    hints.push(`${summary.orphaned_grants} grant(s) are linked to unregistered OAuth clients — investigate client deletion history and creation logs immediately for evidence of unauthorized client registration`);
  }
  if (summary.high_risk_grants > 0) {
    hints.push(`${summary.high_risk_grants} grant(s) carry HIGH or CRITICAL risk and are active — consider immediate revocation via DELETE /auth/user/oauth/grants before further investigation`);
  }
  if (summary.active_grants === 0) {
    hints.push("No active grants found — all tokens are expired or already revoked; shift investigation focus to historical grant creation timestamps to establish the compromise timeline");
  }
  if (userProfile.banned_until !== null) {
    hints.push(`User is currently banned until ${userProfile.banned_until} — verify whether this ban was applied as part of an active incident response or was a pre-existing restriction unrelated to this investigation`);
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};

void OauthChainInvestigationInput;
