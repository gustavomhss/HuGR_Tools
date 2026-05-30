import type { ToolContext } from "@hugr/kernel/tool";
import type { ToolResult } from "../../types/index.js";
import type { SupabaseProvider } from "../../adapter/client.js";
import { UserProfileLookupInput } from "./schema.js";
import type { UserProfileLookupParams, AuthUserResponse, UserProfile } from "./types.js";
import { enforceTokenBudget, getTokenBudget } from "../../adapter/supabase-output.js";
import { noDataError } from "../../adapter/supabase-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────
// Uses GoTrue Admin API: GET /admin/users/{id}

async function fetchAuthUser(
  ctx: ToolContext<SupabaseProvider>,
  params: { user_id: string },
): Promise<AuthUserResponse> {
  if (!ctx.provider.gotrue) {
    throw noDataError(
      "AuthUser",
      "User profile lookup requires the GoTrue Admin API. Set SUPABASE_PROJECT_REF and SUPABASE_SERVICE_ROLE_KEY environment variables.",
    );
  }
  return ctx.provider.gotrue.get<AuthUserResponse>(`/admin/users/${params.user_id}`);
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeAccountStatus(user: AuthUserResponse): string {
  if (
    user.banned_until !== null &&
    user.banned_until !== undefined &&
    new Date(user.banned_until) > new Date()
  ) {
    return "BANNED";
  }
  if (user.confirmed_at === null && user.email_confirmed_at === null) {
    return "UNCONFIRMED";
  }
  return "ACTIVE";
}

function computeDaysSinceLastSignIn(lastSignInAt: string | null | undefined): number | null {
  if (lastSignInAt === null || lastSignInAt === undefined) return null;
  return Math.floor((Date.now() - new Date(lastSignInAt).getTime()) / 86400000);
}

// ─── Handler ─────────────────────────────────────────────────────

export const userProfileLookupHandler= async (rawParams: Record<string, unknown>, ctx: ToolContext<SupabaseProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as UserProfileLookupParams;

  // ── Step 1: Fetch ──────────────────────────────────────────────
  const response = await fetchAuthUser(ctx, params);

  if (!response || !response.id) {
    throw noDataError("AuthUser", `user_id ${params.user_id}`);
  }

  // ── Step 2: Transform ──────────────────────────────────────────
  // t1: EXTRACT fields from response into user_data
  const user_data: AuthUserResponse = {
    id: response.id,
    email: response.email,
    phone: response.phone,
    role: response.role,
    created_at: response.created_at,
    last_sign_in_at: response.last_sign_in_at,
    confirmed_at: response.confirmed_at,
    email_confirmed_at: response.email_confirmed_at,
    phone_confirmed_at: response.phone_confirmed_at,
    banned_until: response.banned_until,
    app_metadata: response.app_metadata,
    user_metadata: response.user_metadata,
  };

  // t2: COMPUTE account_status and days_since_last_sign_in
  const account_status = computeAccountStatus(user_data);
  const days_since_last_sign_in = computeDaysSinceLastSignIn(user_data.last_sign_in_at);

  const profile: UserProfile = {
    ...user_data,
    account_status,
    days_since_last_sign_in,
  };

  // ── Step 3: Format output ──────────────────────────────────────
  const budget = getTokenBudget("concise", ctx.env);

  const contextLine = `User profile for ${params.user_id} — account status: ${account_status}`;

  const parts: string[] = [contextLine];

  // Section 1: User Profile (KV_PAIRS)
  parts.push("\n## User Profile");
  parts.push(`id: ${profile.id}`);
  parts.push(`email: ${profile.email ?? "—"}`);
  parts.push(`phone: ${profile.phone ?? "—"}`);
  parts.push(`role: ${profile.role}`);
  parts.push(`account_status: ${profile.account_status}`);
  parts.push(
    `days_since_last_sign_in: ${profile.days_since_last_sign_in !== null ? String(profile.days_since_last_sign_in) : "never signed in"}`,
  );
  parts.push(`created_at: ${profile.created_at}`);
  parts.push(`last_sign_in_at: ${profile.last_sign_in_at ?? "—"}`);
  parts.push(`confirmed_at: ${profile.confirmed_at ?? "—"}`);
  parts.push(`email_confirmed_at: ${profile.email_confirmed_at ?? "—"}`);
  parts.push(`phone_confirmed_at: ${profile.phone_confirmed_at ?? "—"}`);
  parts.push(`banned_until: ${profile.banned_until ?? "—"}`);

  // Section 2: Account Metadata (KV_PAIRS)
  parts.push("\n## Account Metadata");
  parts.push(`app_metadata: ${JSON.stringify(profile.app_metadata)}`);
  parts.push(`user_metadata: ${JSON.stringify(profile.user_metadata)}`);

  const content = parts.join("\n");

  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

  // ── Step 4: Hints ──────────────────────────────────────────────
  const hints: string[] = [
    "User role values: 'authenticated' = standard user, 'service_role' = service account, '' (empty string) = sign-in not yet completed",
    "confirmed_at and email_confirmed_at are null when the user has not yet verified their email address",
    "banned_until is null or absent when the user is not banned; a future ISO 8601 timestamp indicates an active ban",
  ];

  if (
    profile.banned_until !== null &&
    profile.banned_until !== undefined &&
    new Date(profile.banned_until) > new Date()
  ) {
    hints.push(
      `User is currently banned until ${profile.banned_until} — sign-in will be rejected until the ban expires`,
    );
  }

  if (profile.last_sign_in_at === null || profile.last_sign_in_at === undefined) {
    hints.push(
      "User has never signed in — account may have been created via invite or server-side provisioning",
    );
  }

  if (profile.confirmed_at === null && profile.email_confirmed_at === null) {
    hints.push(
      "User email is unconfirmed — sign-in may be blocked if the project requires email confirmation",
    );
  }

  if (profile.days_since_last_sign_in !== null && profile.days_since_last_sign_in > 90) {
    hints.push(
      `User has not signed in for ${profile.days_since_last_sign_in} days — account may be inactive`,
    );
  }

  return { content: trimmed, hints, pagination };
};

void UserProfileLookupInput;
