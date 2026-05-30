import type { ToolContext } from "@hugr/kernel/tool";
import type { ToolResult } from "../../types/index.js";
import type { SupabaseProvider } from "../../adapter/client.js";
import { JitAccessLifecycleInput } from "./schema.js";
import type {
  JitAccessLifecycleParams,
  JitGrant,
  JitConfig,
  RawAuthUser,
  AuthUsersListResponse,
  TargetUser,
  EnrichedGrant,
  GrantSummary,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/supabase-output.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchJitGrants(
  ctx: ToolContext<SupabaseProvider>,
  params: JitAccessLifecycleParams,
): Promise<unknown> {
  return ctx.provider.supabase.get<unknown>(
    `/v1/projects/${params.project_ref}/database/jit/list`,
    {},
  );
}

async function fetchJitConfig(
  ctx: ToolContext<SupabaseProvider>,
  params: JitAccessLifecycleParams,
): Promise<JitConfig> {
  return ctx.provider.supabase.get<JitConfig>(
    `/v1/projects/${params.project_ref}/jit-access`,
    {},
  );
}

async function fetchAuthUsers(
  ctx: ToolContext<SupabaseProvider>,
  params: JitAccessLifecycleParams,
): Promise<AuthUsersListResponse> {
  const queryParams: Record<string, string> = { page: "1", per_page: "50" };
  if (params.user_email) queryParams["email"] = params.user_email;
  return ctx.provider.supabase.get<AuthUsersListResponse>("/auth/admin/users", queryParams);
}

async function fetchAuthUser(ctx: ToolContext<SupabaseProvider>, userId: string): Promise<RawAuthUser> {
  return ctx.provider.supabase.get<RawAuthUser>(`/auth/admin/users/${userId}`, {});
}

// ─── Normalize helpers ────────────────────────────────────────────

function normalizeJitGrants(raw: unknown): JitGrant[] {
  if (Array.isArray(raw)) return raw as JitGrant[];
  const obj = raw as { items?: JitGrant[] } | null;
  return obj?.items ?? [];
}

function normalizeCandidateUsers(
  c3: AuthUsersListResponse | null,
  params: JitAccessLifecycleParams,
): RawAuthUser[] {
  if (!c3) return [];
  const rawUsers = c3.users ?? [];
  if (!params.user_email) return rawUsers;
  return rawUsers.filter(
    (u) => u.email.toLowerCase() === (params.user_email ?? "").toLowerCase(),
  );
}

// ─── Compute helpers ──────────────────────────────────────────────

function resolveTargetUser(c4: RawAuthUser | null, candidates: RawAuthUser[]): TargetUser | null {
  const raw = c4?.id != null && c4.id !== "" ? c4 : (candidates[0] ?? null);
  if (!raw) return null;
  return {
    id: raw.id,
    email: raw.email,
    role: raw.role,
    confirmed: raw.confirmed_at != null,
    last_sign_in_at: raw.last_sign_in_at ?? null,
  };
}

function enrichGrants(grants: JitGrant[], targetUser: TargetUser | null): EnrichedGrant[] {
  const enriched: EnrichedGrant[] = grants.map((g): EnrichedGrant => {
    const _email =
      targetUser !== null && g.user_id === targetUser.id ? targetUser.email : "unknown";
    const _classification = g.enabled === true ? "ACTIVE" : "INACTIVE";
    return { user_id: g.user_id, enabled: g.enabled, project_ref: g.project_ref, _email, _classification };
  });
  enriched.sort(
    (a, b) =>
      (b.enabled ? 1 : 0) - (a.enabled ? 1 : 0) || a.user_id.localeCompare(b.user_id),
  );
  return enriched;
}

function computeSummary(
  grants: EnrichedGrant[],
  targetUser: TargetUser | null,
  c2: JitConfig | null,
  params: JitAccessLifecycleParams,
): GrantSummary {
  const grantCount = grants.length;
  const activeGrantCount = grants.filter((g) => g._classification === "ACTIVE").length;
  const jitConfigEnabled = c2?.enabled ?? null;
  const summary: GrantSummary = { grantCount, activeGrantCount, jitConfigEnabled };
  if (params.mode === "grant") {
    summary.targetUserVerified = targetUser !== null;
    summary.hasExistingGrant = grants.some((g) => g.user_id === targetUser?.id);
    summary.hasExistingActiveGrant = grants.some(
      (g) => g.user_id === targetUser?.id && g._classification === "ACTIVE",
    );
  } else {
    summary.revokeTargets = grants.filter((g) => g._classification === "ACTIVE");
    summary.inactiveGrants = grants.filter((g) => g._classification === "INACTIVE");
  }
  return summary;
}

// ─── Format helpers ───────────────────────────────────────────────

function buildUserProfileSection(user: TargetUser | null): string {
  if (!user) return "## Target User Profile\n(not resolved)";
  return [
    "## Target User Profile",
    `User ID: ${user.id}`,
    `Email: ${user.email}`,
    `Role: ${user.role}`,
    `Confirmed: ${String(user.confirmed)}`,
    `Last Sign In: ${user.last_sign_in_at ?? "—"}`,
  ].join("\n");
}

function buildGrantsTableSection(shown: EnrichedGrant[]): string {
  const headers = ["User ID", "Email", "Enabled", "Classification"];
  const rows: Record<string, string>[] = shown.map((g) => ({
    "User ID": g.user_id,
    "Email": g._email,
    "Enabled": String(g.enabled),
    "Classification": g._classification,
  }));
  return `## JIT Access Grants\n${formatCSV(headers, rows)}`;
}

function buildSummarySection(summary: GrantSummary, params: JitAccessLifecycleParams): string {
  const lines = [
    "## JIT Access Summary",
    `Total Grants: ${String(summary.grantCount)}`,
    `Active Grants: ${String(summary.activeGrantCount)}`,
    `JIT Config Enabled: ${summary.jitConfigEnabled !== null ? String(summary.jitConfigEnabled) : "unknown"}`,
  ];
  if (params.mode === "grant") {
    lines.push(`Target User Verified: ${String(summary.targetUserVerified ?? false)}`);
    lines.push(`Has Existing Grant: ${String(summary.hasExistingGrant ?? false)}`);
    lines.push(`Has Existing Active Grant: ${String(summary.hasExistingActiveGrant ?? false)}`);
  } else {
    lines.push(`Active Targets: ${String(summary.revokeTargets?.length ?? 0)}`);
    lines.push(`Inactive Grants: ${String(summary.inactiveGrants?.length ?? 0)}`);
  }
  return lines.join("\n");
}

function buildConfigSection(c2: JitConfig | null): string {
  if (!c2) return "## JIT Access Configuration\n(unavailable)";
  return [
    "## JIT Access Configuration",
    `JIT Enabled: ${String(c2.enabled)}`,
    `Project Ref: ${c2.project_ref ?? "—"}`,
  ].join("\n");
}

function buildHints(
  summary: GrantSummary,
  params: JitAccessLifecycleParams,
  degraded: string[],
): string[] {
  const hints: string[] = [
    "JIT access grants allow temporary direct Postgres connections. This tool is read-only — no grants are created or revoked.",
    "Admin user lookups (/auth/admin/users) require APIKeyAuth + AdminAuth permissions per Supabase auth endpoint conventions.",
    "Grant classification: enabled=true means the JIT grant is currently ACTIVE and the user has direct database access.",
  ];
  if (summary.grantCount === 0) {
    hints.push(`No existing JIT grants found for project ${params.project_ref}. Grant prep can proceed without conflicts.`);
  }
  if (params.mode === "grant" && summary.hasExistingActiveGrant === true) {
    hints.push("Target user already has an ACTIVE JIT grant. Review whether a new grant is necessary before proceeding.");
  }
  if (params.mode === "grant" && summary.targetUserVerified === false) {
    hints.push("Target user could not be verified in the auth system. Confirm the email address before granting JIT access.");
  }
  if (params.mode === "revoke" && summary.activeGrantCount > 0) {
    hints.push(`${summary.activeGrantCount} active JIT grant(s) found. Revocation will terminate live direct database connections.`);
  }
  if (params.mode === "revoke" && summary.activeGrantCount === 0) {
    hints.push("No active JIT grants found. Revocation may already be complete or grants were never activated.");
  }
  if (summary.jitConfigEnabled === false) {
    hints.push(`JIT access is globally disabled for project ${params.project_ref}. Existing grants may be inoperable.`);
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const jitAccessLifecycleHandler= async (rawParams: Record<string, unknown>, ctx: ToolContext<SupabaseProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as JitAccessLifecycleParams;

  // Step 1: Fetch c1, c2, c3 in parallel
  const [r1, r2, r3] = await Promise.allSettled([
    fetchJitGrants(ctx, params),
    fetchJitConfig(ctx, params),
    fetchAuthUsers(ctx, params),
  ]);

  if (r1.status === "rejected") throw r1.reason;

  const c2Response = r2.status === "fulfilled" ? r2.value : null;
  const c3Response = r3.status === "fulfilled" ? r3.value : null;
  const degraded: string[] = [];
  if (r2.status === "rejected") degraded.push("DatabaseJitAccess config");
  if (r3.status === "rejected") degraded.push("AuthUser");

  // t1: Normalize JIT grants
  const jitGrants = normalizeJitGrants(r1.value);
  // t2: Normalize candidate users
  const candidateUsers = normalizeCandidateUsers(c3Response, params);

  // Step 2: Fetch c4 (ENRICHMENT — depends on c3)
  const userId = params.user_id ?? candidateUsers[0]?.id ?? jitGrants[0]?.user_id;
  let c4Response: RawAuthUser | null = null;
  if (userId) {
    try {
      c4Response = await fetchAuthUser(ctx, userId);
    } catch {
      degraded.push("AuthUser detail");
    }
  }

  // t3: Resolve target user
  const targetUser = resolveTargetUser(c4Response, candidateUsers);
  // t4: Enrich grants
  const enrichedGrants = enrichGrants(jitGrants, targetUser);
  // t5: Compute summary
  const summary = computeSummary(enrichedGrants, targetUser, c2Response, params);

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = enrichedGrants.length;
  const shown = enrichedGrants.slice(0, maxResults);
  const contextLine = `Showing ${total} JIT grants for project ${params.project_ref} — mode: ${params.mode}`;
  const content = [
    contextLine,
    "",
    buildUserProfileSection(targetUser),
    "",
    buildGrantsTableSection(shown),
    "",
    buildSummarySection(summary, params),
    "",
    buildConfigSection(c2Response),
  ].join("\n");

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, total, shown.length, 0,
  );

  // Step 4: Hints
  const hints = buildHints(summary, params, degraded);

  return { content: trimmed, hints, pagination };
};

void JitAccessLifecycleInput;
