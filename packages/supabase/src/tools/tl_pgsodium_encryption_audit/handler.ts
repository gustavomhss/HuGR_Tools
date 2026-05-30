import type { ToolContext } from "@hugr/kernel/tool";
import type { ToolResult } from "../../types/index.js";
import type { SupabaseProvider } from "../../adapter/client.js";
import { PgsodiumEncryptionAuditInput } from "./schema.js";
import type {
  PgsodiumEncryptionAuditParams,
  PgsodiumConfigResponse,
  PostgRESTConfigResponse,
  AuditSnapshot,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/supabase-output.js";
import { noDataError } from "../../adapter/supabase-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchPgsodiumConfig(
  ctx: ToolContext<SupabaseProvider>,
  projectRef: string,
): Promise<PgsodiumConfigResponse> {
  return ctx.provider.supabase.get<PgsodiumConfigResponse>(
    `/v1/projects/${projectRef}/pgsodium`,
  );
}

async function fetchPostgRESTConfig(
  ctx: ToolContext<SupabaseProvider>,
  projectRef: string,
): Promise<PostgRESTConfigResponse> {
  return ctx.provider.supabase.get<PostgRESTConfigResponse>(
    `/v1/projects/${projectRef}/postgrest`,
  );
}

// ─── Compute helpers ──────────────────────────────────────────────

function computeEncryptionFlags(
  pgsodiumConfig: PgsodiumConfigResponse,
  postgrestConfig: PostgRESTConfigResponse,
): { pgsodiumActive: boolean; jwtSecretConfigured: boolean } {
  const pgsodiumActive =
    pgsodiumConfig.root_key !== null &&
    pgsodiumConfig.root_key !== "" &&
    pgsodiumConfig.root_key !== undefined;

  const jwtSecretConfigured =
    postgrestConfig.jwt_secret !== null &&
    postgrestConfig.jwt_secret !== "" &&
    postgrestConfig.jwt_secret !== undefined;

  return { pgsodiumActive, jwtSecretConfigured };
}

function buildAuditSnapshot(
  pgsodiumConfig: PgsodiumConfigResponse,
  postgrestConfig: PostgRESTConfigResponse,
  flags: { pgsodiumActive: boolean; jwtSecretConfigured: boolean },
): AuditSnapshot {
  return {
    pgsodium: {
      root_key: pgsodiumConfig.root_key ?? null,
      active: flags.pgsodiumActive,
    },
    postgrest: {
      db_schema: postgrestConfig.db_schema ?? null,
      db_extra_search_path: postgrestConfig.db_extra_search_path ?? null,
      max_rows: postgrestConfig.max_rows ?? null,
      db_pool: postgrestConfig.db_pool ?? null,
      jwt_secret: postgrestConfig.jwt_secret ? "[REDACTED]" : null,
      jwt_secret_is_base64: postgrestConfig.jwt_secret_is_base64 ?? null,
      db_anon_role: postgrestConfig.db_anon_role ?? null,
      jwtConfigured: flags.jwtSecretConfigured,
    },
  };
}

// ─── Handler ──────────────────────────────────────────────────────

export const pgsodiumEncryptionAuditHandler= async (rawParams: Record<string, unknown>, ctx: ToolContext<SupabaseProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as PgsodiumEncryptionAuditParams;

  // ── Step 1: Fetch data (Tier B — Promise.allSettled, FAIL_FAST) ──
  const [r1, r2] = await Promise.allSettled([
    fetchPgsodiumConfig(ctx, params.project_ref),
    fetchPostgRESTConfig(ctx, params.project_ref),
  ]);

  if (r1.status === "rejected") throw r1.reason as Error;
  if (r2.status === "rejected") throw r2.reason as Error;

  const pgsodiumConfig = r1.value;
  const postgrestConfig = r2.value;

  if (!pgsodiumConfig) throw noDataError("PgsodiumConfig", "project pgsodium configuration");

  // ── Step 2: Transform (t1 → t2 → t3 → t4) ──────────────────────
  const flags = computeEncryptionFlags(pgsodiumConfig, postgrestConfig);
  const auditSnapshot = buildAuditSnapshot(pgsodiumConfig, postgrestConfig, flags);

  // ── Step 3: Format output ────────────────────────────────────────
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");

  // KV_PAIRS: Pgsodium Encryption State
  const kvLines = [
    `Root Key: ${auditSnapshot.pgsodium.active ? "[CONFIGURED]" : "not set"}`,
    `Active: ${auditSnapshot.pgsodium.active ? "Yes" : "No"}`,
  ].join("\n");

  // TABLE: PostgREST Configuration
  const allRows: Record<string, string>[] = [
    { "Setting": "db_schema", "Value": auditSnapshot.postgrest.db_schema ?? "null" },
    { "Setting": "db_extra_search_path", "Value": auditSnapshot.postgrest.db_extra_search_path ?? "null" },
    { "Setting": "max_rows", "Value": String(auditSnapshot.postgrest.max_rows ?? "null") },
    { "Setting": "db_pool", "Value": String(auditSnapshot.postgrest.db_pool ?? "null") },
    { "Setting": "jwt_secret", "Value": auditSnapshot.postgrest.jwt_secret ?? "not set" },
    { "Setting": "jwt_secret_is_base64", "Value": String(auditSnapshot.postgrest.jwt_secret_is_base64 ?? "null") },
    { "Setting": "db_anon_role", "Value": auditSnapshot.postgrest.db_anon_role ?? "null" },
    { "Setting": "jwt_configured", "Value": auditSnapshot.postgrest.jwtConfigured ? "Yes" : "No" },
  ];

  const total = allRows.length;
  const rows = allRows.slice(0, maxResults);
  const headers = ["Setting", "Value"];
  const csv = formatCSV(headers, rows);

  const contextLine = `Encryption audit for project ${params.project_ref}`;
  const content = [
    contextLine,
    "",
    "## Pgsodium Encryption State",
    kvLines,
    "",
    "## PostgREST Configuration",
    csv,
  ].join("\n");

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, total, rows.length, 0,
  );

  // ── Step 4: Hints ─────────────────────────────────────────────
  const hints: string[] = [
    "pgsodium provides transparent column-level encryption (Vault) via the root_key — a missing or empty root_key means Vault encryption is not active",
    "PostgREST JWT secret controls API-level authentication; it must match the project's JWT signing key for auth to function correctly",
    "jwt_secret_is_base64: true means the JWT secret is stored as a base64-encoded value and must be decoded before use",
  ];

  if (!auditSnapshot.pgsodium.active) {
    hints.push(
      "pgsodium root_key is not configured — Vault (transparent column-level encryption) is not active for this project",
    );
  }
  if (!auditSnapshot.postgrest.jwtConfigured) {
    hints.push(
      "PostgREST jwt_secret is not set — PostgREST API authentication may not be enforced",
    );
  }

  // ── Step 5: Return ────────────────────────────────────────────
  return { content: trimmed, hints, pagination };
};

void PgsodiumEncryptionAuditInput;
