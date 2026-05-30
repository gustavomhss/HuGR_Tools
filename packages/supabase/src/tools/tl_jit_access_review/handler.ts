import type { ToolContext } from "@hugr/kernel/tool";
import type { ToolResult } from "../../types/index.js";
import type { SupabaseProvider } from "../../adapter/client.js";
import { JitAccessReviewInput } from "./schema.js";
import type {
  JitAccessReviewParams,
  DatabaseJitAccessGrant,
  AuthUserData,
  EnrichedGrant,
} from "./types.js";
import {
  formatCSV,
  enforceTokenBudget,
  getTokenBudget,
  getMaxResults,
} from "../../adapter/supabase-output.js";
import { noDataError } from "../../adapter/supabase-errors.js";

// ─── Constants ───────────────────────────────────────────────────

const AUTH_USER_FALLBACK: AuthUserData = {
  id: null,
  email: "unknown",
  role: "unknown",
  last_sign_in_at: null,
};

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchJitGrants(
  ctx: ToolContext<SupabaseProvider>,
  params: { project_ref: string },
): Promise<DatabaseJitAccessGrant[]> {
  const raw = await ctx.provider.supabase.get<
    | DatabaseJitAccessGrant[]
    | { items: DatabaseJitAccessGrant[] }
    | { grants: DatabaseJitAccessGrant[] }
  >(`/v1/projects/${params.project_ref}/database/jit/list`);

  if (Array.isArray(raw)) return raw;
  if (
    typeof raw === "object" &&
    raw !== null &&
    "items" in raw &&
    Array.isArray((raw as { items: DatabaseJitAccessGrant[] }).items)
  ) {
    return (raw as { items: DatabaseJitAccessGrant[] }).items;
  }
  if (
    typeof raw === "object" &&
    raw !== null &&
    "grants" in raw &&
    Array.isArray((raw as { grants: DatabaseJitAccessGrant[] }).grants)
  ) {
    return (raw as { grants: DatabaseJitAccessGrant[] }).grants;
  }
  return [];
}

async function fetchAuthUser(
  ctx: ToolContext<SupabaseProvider>,
  userId: string,
): Promise<AuthUserData> {
  return ctx.provider.supabase.get<AuthUserData>(`/auth/admin/users/${userId}`);
}

// ─── Derive helpers ──────────────────────────────────────────────

function deriveEnrichedGrants(
  grants: DatabaseJitAccessGrant[],
  userMap: Map<string, AuthUserData>,
): EnrichedGrant[] {
  return grants.map((grant) => {
    const user = userMap.get(grant.user_id) ?? AUTH_USER_FALLBACK;
    return {
      user_id: grant.user_id,
      email: user.email,
      role: user.role,
      enabled: grant.enabled,
      project_ref: grant.project_ref,
      created_at: grant.created_at,
      last_sign_in_at: user.last_sign_in_at,
    };
  });
}

// ─── Handler ─────────────────────────────────────────────────────

export const jitAccessReviewHandler= async (rawParams: Record<string, unknown>, ctx: ToolContext<SupabaseProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as JitAccessReviewParams;

  // ── Step 1: Fetch JIT grants (CRITICAL) ────────────────────────
  const jitGrants = await fetchJitGrants(ctx, params);

  if (jitGrants.length === 0) {
    throw noDataError("DatabaseJitAccess", `project ${params.project_ref}`);
  }

  // ── Step 2: Parallel-fetch user details (ENRICHMENT) ───────────
  const uniqueUserIds = [...new Set(jitGrants.map((g) => g.user_id))];
  const userResults = await Promise.allSettled(
    uniqueUserIds.map((userId) => fetchAuthUser(ctx, userId)),
  );

  const userMap = new Map<string, AuthUserData>();
  uniqueUserIds.forEach((userId, i) => {
    const result = userResults[i];
    const userData =
      result !== undefined && result.status === "fulfilled"
        ? result.value
        : AUTH_USER_FALLBACK;
    userMap.set(userId, userData);
  });

  // ── Step 3: Join (t2) ──────────────────────────────────────────
  const enrichedGrants = deriveEnrichedGrants(jitGrants, userMap);

  // ── Step 4: Sort (t3) — enabled DESC, email ASC ───────────────
  const sortedGrants = [...enrichedGrants].sort((a, b) => {
    if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
    return a.email.localeCompare(b.email);
  });

  // ── Step 5: Aggregate (t4) ─────────────────────────────────────
  const totalGrants = enrichedGrants.length;
  const enabledGrantCount = enrichedGrants.filter((g) => g.enabled).length;
  const disabledGrantCount = enrichedGrants.filter((g) => !g.enabled).length;

  // ── Step 6: Format output ──────────────────────────────────────
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = sortedGrants.length;
  const shown = sortedGrants.slice(0, maxResults);

  const headers = [
    "Email",
    "User ID",
    "Enabled",
    "Role",
    "Grant Created At",
    "Last Sign In",
  ];
  const rows: Record<string, string>[] = shown.map((g) => ({
    "Email": g.email,
    "User ID": g.user_id,
    "Enabled": String(g.enabled),
    "Role": g.role,
    "Grant Created At": g.created_at,
    "Last Sign In": g.last_sign_in_at ?? "never",
  }));

  const contextLine = `Showing ${totalGrants} JIT access grants for project ${params.project_ref} (${enabledGrantCount} enabled, ${disabledGrantCount} disabled)`;
  const summaryLines = [
    `Total Grants: ${totalGrants}`,
    `Enabled: ${enabledGrantCount}`,
    `Disabled: ${disabledGrantCount}`,
  ].join("\n");

  const csvTable = formatCSV(headers, rows);
  const content = `${contextLine}\n\n## JIT Access Grant Roster\n\n${csvTable}\n\n## Summary\n\n${summaryLines}`;

  const { content: trimmed, pagination } = enforceTokenBudget(
    content,
    budget,
    total,
    shown.length,
    0,
  );

  // ── Step 7: Hints ──────────────────────────────────────────────
  const hints: string[] = [
    "JIT access grants are temporary database access permissions scoped to individual users. enabled=true indicates the grant is currently active.",
    "This report is intended for quarterly GRC compliance review. Verify each active grant has a corresponding approval ticket before sign-off.",
  ];

  if (enabledGrantCount > 0) {
    hints.push(
      `${enabledGrantCount} grant(s) are currently enabled and require GRC reviewer sign-off.`,
    );
  }
  if (disabledGrantCount > 0) {
    hints.push(
      `${disabledGrantCount} grant(s) are disabled and may be eligible for removal to reduce access surface.`,
    );
  }

  return { content: trimmed, hints, pagination };
};

void JitAccessReviewInput;
