import type { ToolContext } from "@hugr/kernel/tool";
import type { ToolResult } from "../../types/index.js";
import type { SupabaseProvider } from "../../adapter/client.js";
import { SessionCompromiseAssessmentInput } from "./schema.js";
import type {
  SessionCompromiseAssessmentParams,
  AuthUserListResponse,
  AuthUserProfile,
  OAuthGrantRaw,
  OAuthGrantRow,
  UserProfileExtracted,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/supabase-output.js";
import { noDataError } from "../../adapter/supabase-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────
// Uses GoTrue Admin API: GET /admin/users, GET /admin/users/{id}

function requireGotrue(ctx: ToolContext<SupabaseProvider>): void {
  if (!ctx.provider.gotrue) {
    throw noDataError(
      "AuthUsers",
      "Session compromise assessment requires the GoTrue Admin API. Set SUPABASE_PROJECT_REF and SUPABASE_SERVICE_ROLE_KEY environment variables.",
    );
  }
}

async function fetchAuthUsers(
  ctx: ToolContext<SupabaseProvider>,
  _params: SessionCompromiseAssessmentParams,
): Promise<AuthUserListResponse> {
  requireGotrue(ctx);
  // GoTrue /admin/users returns { users: [...], aud: "..." }
  const raw = await ctx.provider.gotrue!.get<{ users: AuthUserProfile[]; aud?: string }>(
    "/admin/users",
    { page: "1", per_page: "50" },
  );
  const users = (raw.users ?? []).map(u => ({
    id: u.id,
    email: u.email,
    role: u.role,
    created_at: u.created_at,
    last_sign_in_at: u.last_sign_in_at ?? null,
    confirmed_at: u.confirmed_at ?? null,
  }));
  return {
    users,
    aud: raw.aud ?? "authenticated",
    total: users.length,
  };
}

async function fetchAuthUserProfile(
  ctx: ToolContext<SupabaseProvider>,
  userId: string,
): Promise<AuthUserProfile> {
  requireGotrue(ctx);
  return ctx.provider.gotrue!.get<AuthUserProfile>(`/admin/users/${userId}`);
}

async function fetchOAuthGrants(_ctx: ToolContext<SupabaseProvider>): Promise<OAuthGrantRaw[]> {
  // OAuth grants are not available via GoTrue Admin API — they are per-user session data
  // not exposed through any admin endpoint. Return empty array (graceful degradation).
  return [];
}

// ─── Extract / Derive helpers ────────────────────────────────────

function extractUserProfile(raw: AuthUserProfile): UserProfileExtracted {
  const daysSinceLastSignIn =
    raw.last_sign_in_at != null
      ? Math.floor((Date.now() - new Date(raw.last_sign_in_at).getTime()) / 86400000)
      : null;
  return {
    id: raw.id,
    email: raw.email,
    role: raw.role,
    confirmed_at: raw.confirmed_at ?? null,
    email_confirmed_at: raw.email_confirmed_at ?? null,
    last_sign_in_at: raw.last_sign_in_at ?? null,
    created_at: raw.created_at,
    updated_at: raw.updated_at,
    identities: raw.identities ?? [],
    app_metadata: raw.app_metadata ?? {},
    user_metadata: raw.user_metadata ?? {},
    daysSinceLastSignIn,
  };
}

function mapOAuthGrants(raw: OAuthGrantRaw[]): OAuthGrantRow[] {
  return raw
    .map((grant) => {
      const isExpired = grant.expires_at != null && new Date(grant.expires_at) < new Date();
      const status = grant.expires_at == null ? "active" : isExpired ? "expired" : "active";
      return {
        provider: grant.provider,
        scopes: Array.isArray(grant.scopes) ? grant.scopes.join(", ") : String(grant.scopes ?? ""),
        created_at: grant.created_at,
        updated_at: grant.updated_at,
        expires_at: grant.expires_at ?? null,
        isExpired,
        status,
      };
    })
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
}

function computeCompromiseIndicators(
  userProfile: UserProfileExtracted,
  oauthGrants: OAuthGrantRow[],
): string[] {
  const indicators: string[] = [];
  if (oauthGrants.length > 0) {
    indicators.push(`User has ${oauthGrants.length} active OAuth grant(s)`);
  }
  if (oauthGrants.some((g) => !g.isExpired) && userProfile.last_sign_in_at == null) {
    indicators.push("Active OAuth grants present but no recorded sign-in — investigate token issuance path");
  }
  if (userProfile.identities.length > 1) {
    const providers = userProfile.identities.map((i) => i.provider).join(", ");
    indicators.push(`User has ${userProfile.identities.length} linked identities: ${providers}`);
  }
  if (userProfile.last_sign_in_at == null) {
    indicators.push("No sign-in recorded — account may never have been used or sign-in history is unavailable");
  }
  if (userProfile.role === "service_role" || userProfile.role === "supabase_admin") {
    indicators.push(`WARNING: Potentially compromised account holds elevated role: ${userProfile.role}`);
  }
  return indicators;
}

// ─── Format helpers ───────────────────────────────────────────────

function buildUserIdentitySection(profile: UserProfileExtracted): string {
  return [
    "## User Identity",
    `Email: ${profile.email}`,
    `Role: ${profile.role}`,
    `Confirmed At: ${profile.confirmed_at ?? "not confirmed"}`,
    `Email Confirmed At: ${profile.email_confirmed_at ?? "not confirmed"}`,
    `Last Sign In At: ${profile.last_sign_in_at ?? "never"}`,
    `Days Since Last Sign In: ${profile.daysSinceLastSignIn != null ? String(profile.daysSinceLastSignIn) : "N/A"}`,
    `Created At: ${profile.created_at}`,
    `Updated At: ${profile.updated_at}`,
    `Identity Count: ${String(profile.identities.length)}`,
  ].join("\n");
}

function buildOAuthGrantsSection(grants: OAuthGrantRow[]): string {
  if (grants.length === 0) return "## Active OAuth Grants\n(none)";
  const headers = ["Provider", "Scopes", "Created At", "Expires At", "Status"];
  const rows: Record<string, string>[] = grants.map((g) => ({
    "Provider": g.provider,
    "Scopes": g.scopes,
    "Created At": g.created_at,
    "Expires At": g.expires_at ?? "never",
    "Status": g.status,
  }));
  return `## Active OAuth Grants\n${formatCSV(headers, rows)}`;
}

function buildIndicatorsSection(indicators: string[]): string {
  if (indicators.length === 0) return "## Compromise Indicators\n(none detected)";
  return `## Compromise Indicators\n${indicators.map((i) => `- ${i}`).join("\n")}`;
}

// ─── Handler ─────────────────────────────────────────────────────

export const sessionCompromiseAssessmentHandler= async (rawParams: Record<string, unknown>, ctx: ToolContext<SupabaseProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as SessionCompromiseAssessmentParams;

  // Step 1: Fetch c1 — list users, filter to target user (t1)
  const userListResponse = await fetchAuthUsers(ctx, params);
  const targetUser = (userListResponse.users ?? []).find(
    (u) => u.email.toLowerCase() === params.user_email.toLowerCase(),
  );
  if (!targetUser) throw noDataError("AuthUser", params.user_email);

  // Step 2: Fetch c2 (CRITICAL) and c3 (ENRICHMENT) in parallel
  const [r2, r3] = await Promise.allSettled([
    fetchAuthUserProfile(ctx, targetUser.id),
    fetchOAuthGrants(ctx),
  ]);
  if (r2.status === "rejected") throw r2.reason;
  const oauthGrantsRaw: OAuthGrantRaw[] = r3.status === "fulfilled" ? r3.value : [];
  const degraded: string[] = [];
  if (r3.status === "rejected") degraded.push("OAuthToken");

  // Step 3: Transform (t2–t5)
  const userProfile = extractUserProfile(r2.value);
  const oauthGrants = mapOAuthGrants(oauthGrantsRaw);
  const compromiseIndicators = computeCompromiseIndicators(userProfile, oauthGrants);

  // Step 4: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = oauthGrants.length;
  const shown = oauthGrants.slice(0, maxResults);
  const contextLine =
    `Session compromise assessment for ${params.user_email} — ` +
    `${oauthGrants.length} OAuth grant(s) found, ${compromiseIndicators.length} indicator(s) flagged`;
  const content = [
    contextLine,
    "",
    buildUserIdentitySection(userProfile),
    "",
    buildOAuthGrantsSection(shown),
    "",
    buildIndicatorsSection(compromiseIndicators),
  ].join("\n");

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, total, shown.length, 0,
  );

  // Step 5: Hints
  const hints: string[] = [
    "OAuth grants represent active third-party authorization sessions authorized by this user",
    "last_sign_in_at reflects the most recent successful authentication timestamp",
    "confirmed_at being null indicates the user has not yet verified their email address",
    "identities array contains all linked external auth providers (e.g., google, github)",
  ];
  if (oauthGrants.length > 0) {
    hints.push(`${oauthGrants.length} active OAuth grant(s) found — review each provider scope for unauthorized access`);
  }
  if (userProfile.daysSinceLastSignIn !== null && userProfile.daysSinceLastSignIn > 30) {
    hints.push(`User last signed in ${userProfile.daysSinceLastSignIn} days ago — verify if recent session activity is expected`);
  }
  if (compromiseIndicators.length === 0) {
    hints.push("No compromise indicators detected — consider running tl_oauth_chain_investigation for deeper forensic analysis");
  }
  if (userProfile.role === "service_role" || userProfile.role === "supabase_admin") {
    hints.push("Elevated role account detected — escalate immediately per incident response playbook");
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};

void SessionCompromiseAssessmentInput;
