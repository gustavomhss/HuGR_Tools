// ─── Imports ─────────────────────────────────────────────────────

import type { ToolContext } from "@hugr/kernel/tool";
import type { ToolResult } from "../../types/index.js";
import type { SupabaseProvider } from "../../adapter/client.js";
import type { PaginationInfo } from "../../types/index.js";
import { UserMfaProfileInput } from "./schema.js";
import type {
  UserMfaProfileParams,
  AuthUserBase,
  AuthUserDetail,
  AuthUsersResponse,
  MfaFactor,
  UserWithFactors,
  AuditSummary,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/supabase-output.js";
import { noDataError } from "../../adapter/supabase-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────
// Uses GoTrue Admin API: GET /admin/users, GET /admin/users/{id}, GET /admin/users/{id}/factors

function requireGotrue(ctx: ToolContext<SupabaseProvider>): void {
  if (!ctx.provider.gotrue) {
    throw noDataError(
      "AuthUsers",
      "MFA profile requires the GoTrue Admin API. Set SUPABASE_PROJECT_REF and SUPABASE_SERVICE_ROLE_KEY environment variables.",
    );
  }
}

async function fetchAuthUsers(
  ctx: ToolContext<SupabaseProvider>,
  params: UserMfaProfileParams,
): Promise<AuthUsersResponse> {
  requireGotrue(ctx);
  const queryParams: Record<string, string> = {
    page: String(params.page ?? 1),
    per_page: String(params.per_page ?? 50),
  };
  // GoTrue /admin/users returns { users: [...], aud: "..." } without a total field
  const raw = await ctx.provider.gotrue!.get<{ users: AuthUserBase[]; aud?: string }>(
    "/admin/users",
    queryParams,
  );
  return {
    users: raw.users ?? [],
    total: (raw.users ?? []).length,
  };
}

async function fetchAuthUserDetail(
  ctx: ToolContext<SupabaseProvider>,
  userId: string,
): Promise<AuthUserDetail | null> {
  requireGotrue(ctx);
  try {
    return await ctx.provider.gotrue!.get<AuthUserDetail>(`/admin/users/${userId}`);
  } catch {
    return null;
  }
}

async function fetchUserFactors(
  ctx: ToolContext<SupabaseProvider>,
  userId: string,
): Promise<MfaFactor[]> {
  requireGotrue(ctx);
  try {
    return await ctx.provider.gotrue!.get<MfaFactor[]>(`/admin/users/${userId}/factors`);
  } catch {
    return [];
  }
}

// ─── Compute helpers ──────────────────────────────────────────────

function computeMfaStatus(
  user: AuthUserBase,
  factors: MfaFactor[],
  detail?: AuthUserDetail | null,
): UserWithFactors {
  return {
    id: user.id,
    email: user.email,
    role: user.role,
    created_at: user.created_at,
    last_sign_in_at: user.last_sign_in_at,
    confirmed_at: user.confirmed_at,
    ...(detail ? {
      app_metadata: detail.app_metadata,
      user_metadata: detail.user_metadata,
      banned_until: detail.banned_until,
    } : {}),
    mfa_factors: factors,
    mfa_enrolled: factors.length > 0,
    mfa_verified: factors.some(f => f.status === "verified"),
    factor_count: factors.length,
    factor_types: factors.map(f => f.factor_type).join(", "),
  };
}

// ─── Format helpers ───────────────────────────────────────────────

function formatIndividualSection(user: UserWithFactors): string {
  const kvLines = [
    `ID: ${user.id}`,
    `Email: ${user.email}`,
    `Role: ${user.role}`,
    `Created At: ${user.created_at}`,
    `Last Sign-In: ${user.last_sign_in_at ?? "Never"}`,
    `Confirmed At: ${user.confirmed_at ?? "Not confirmed"}`,
    user.banned_until != null ? `Banned Until: ${user.banned_until}` : null,
    `MFA Enrolled: ${String(user.mfa_enrolled)}`,
    `MFA Verified: ${String(user.mfa_verified)}`,
    `Factor Count: ${user.factor_count}`,
    `Factor Types: ${user.factor_types || "None"}`,
  ].filter(Boolean).join("\n");

  const headers = ["Factor ID", "Type", "Status", "Friendly Name", "Enrolled At"];
  const rows: Record<string, string>[] = user.mfa_factors.map(f => ({
    "Factor ID": f.id,
    "Type": f.factor_type,
    "Status": f.status,
    "Friendly Name": f.friendly_name ?? "",
    "Enrolled At": f.created_at,
  }));
  const factorsContent = rows.length > 0
    ? `\n\nMFA Factors\n${formatCSV(headers, rows)}`
    : "\n\nMFA Factors\nNo factors enrolled.";

  return `User Profile\n${kvLines}${factorsContent}`;
}

function formatAuditSection(
  shown: UserWithFactors[],
  total: number,
  summary: AuditSummary,
): string {
  const headers = ["Email", "Role", "MFA Enrolled", "Factor Count", "Factor Types", "Last Sign-In"];
  const rows: Record<string, string>[] = shown.map(u => ({
    "Email": u.email,
    "Role": u.role,
    "MFA Enrolled": String(u.mfa_enrolled),
    "Factor Count": String(u.factor_count),
    "Factor Types": u.factor_types,
    "Last Sign-In": u.last_sign_in_at ?? "Never",
  }));
  const summaryLines = [
    `Total Users: ${summary.total_users}`,
    `Enrolled: ${summary.enrolled_count}`,
    `Unenrolled: ${summary.unenrolled_count}`,
    `Enrollment Rate: ${summary.enrollment_pct}%`,
  ].join("\n");
  const contextLine = `Showing ${shown.length} of ${total} users`;
  return `${contextLine}\n\nMFA Enforcement Audit\n${formatCSV(headers, rows)}\n\nEnrollment Summary\n${summaryLines}`;
}

// ─── Mode handlers ────────────────────────────────────────────────

async function handleIndividualMode(
  ctx: ToolContext<SupabaseProvider>,
  params: UserMfaProfileParams,
  targetUser: AuthUserBase,
): Promise<{ content: string; hints: string[]; pagination?: PaginationInfo }> {
  const budget = getTokenBudget("concise", ctx.env);
  const userId = params.user_id ?? targetUser.id;

  const [c2Result, c3Result] = await Promise.allSettled([
    fetchAuthUserDetail(ctx, userId),
    fetchUserFactors(ctx, userId),
  ]);

  const userDetail = c2Result.status === "fulfilled" ? c2Result.value : null;
  const factors = c3Result.status === "fulfilled" ? c3Result.value : [];
  const userWithFactors = computeMfaStatus(targetUser, factors, userDetail);

  const content = formatIndividualSection(userWithFactors);
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

  const hints: string[] = [
    "MFA factor status values: 'verified' = active and challenge-verify flow completed, 'unverified' = enrolled but not yet verified",
    "Factor types include 'totp' (time-based one-time password) and 'phone' (SMS-based OTP)",
    "Admin operations on /auth/admin/* require both API key and admin-level authentication",
  ];
  if (userWithFactors.factor_count === 0) {
    hints.push("This user has no MFA factors enrolled");
  }
  if (userWithFactors.mfa_factors.some(f => f.status === "unverified")) {
    hints.push("This user has unverified MFA factors — enrollment is incomplete until the challenge-verify flow is completed");
  }

  return { content: trimmed, hints, pagination };
}

async function handleAuditMode(
  ctx: ToolContext<SupabaseProvider>,
  targetUsers: AuthUserBase[],
): Promise<{ content: string; hints: string[]; pagination?: PaginationInfo }> {
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");

  // Fetch c3 for each user serially (t4)
  const factorsMap = new Map<string, MfaFactor[]>();
  for (const user of targetUsers) {
    const factors = await fetchUserFactors(ctx, user.id);
    factorsMap.set(user.id, factors);
  }

  // Compute MFA status (t5)
  const usersWithFactors: UserWithFactors[] = targetUsers.map(u =>
    computeMfaStatus(u, factorsMap.get(u.id) ?? []),
  );

  // Sort by email ASC (t6)
  const sorted = [...usersWithFactors].sort((a, b) =>
    a.email.toLowerCase().localeCompare(b.email.toLowerCase()),
  );

  // Audit summary (t7)
  const enrolledCount = sorted.filter(u => u.mfa_enrolled).length;
  const summary: AuditSummary = {
    total_users: sorted.length,
    enrolled_count: enrolledCount,
    unenrolled_count: sorted.length - enrolledCount,
    enrollment_pct: sorted.length > 0
      ? parseFloat((enrolledCount / sorted.length * 100).toFixed(1))
      : 0,
  };

  const shown = sorted.slice(0, maxResults);
  const content = formatAuditSection(shown, sorted.length, summary);
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, sorted.length, shown.length, 0,
  );

  const hints: string[] = [
    "MFA factor status values: 'verified' = active and challenge-verify flow completed, 'unverified' = enrolled but not yet verified",
    "Factor types include 'totp' (time-based one-time password) and 'phone' (SMS-based OTP)",
    "Admin operations on /auth/admin/* require both API key and admin-level authentication",
  ];
  if (summary.unenrolled_count > 0) {
    hints.push(`${summary.unenrolled_count} of ${summary.total_users} users have no MFA factors enrolled (${summary.enrollment_pct}% enrollment rate)`);
  }
  if (summary.enrollment_pct < 50) {
    hints.push("MFA enrollment rate is below 50% — consider enabling MFA enforcement policy in the project AuthConfig");
  }

  return { content: trimmed, hints, pagination };
}

// ─── Handler ──────────────────────────────────────────────────────

export const userMfaProfileHandler= async (rawParams: Record<string, unknown>, ctx: ToolContext<SupabaseProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as UserMfaProfileParams;
  const isIndividual = Boolean(params.user_id || params.email);

  // Step 1: Fetch c1 (CRITICAL)
  const usersResp = await fetchAuthUsers(ctx, params);
  const users: AuthUserBase[] = Array.isArray(usersResp.users) ? usersResp.users : [];

  // Step 2: Filter target users (t2)
  let targetUsers: AuthUserBase[];
  if (isIndividual) {
    targetUsers = users.filter(u =>
      (params.user_id !== undefined && u.id === params.user_id) ||
      (params.email !== undefined && u.email.toLowerCase() === params.email.toLowerCase()),
    );
    if (targetUsers.length === 0) {
      throw noDataError("AuthUser", "individual MFA profile lookup");
    }
  } else {
    targetUsers = users;
    if (targetUsers.length === 0) {
      throw noDataError("AuthUser", "MFA enrollment audit");
    }
  }

  if (isIndividual) {
    return handleIndividualMode(ctx, params, targetUsers[0]!);
  }
  return handleAuditMode(ctx, targetUsers);
};

void UserMfaProfileInput;
