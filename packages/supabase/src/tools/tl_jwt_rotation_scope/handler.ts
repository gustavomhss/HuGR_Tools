// ─── Imports ─────────────────────────────────────────────────────

import type { ToolContext } from "@hugr/kernel/tool";
import type { ToolResult } from "../../types/index.js";
import type { SupabaseProvider } from "../../adapter/client.js";
import { JwtRotationScopeInput } from "./schema.js";
import type {
  JwtRotationScopeParams,
  PostgRESTConfigResponse,
  EdgeFunctionResponse,
  SecretResponse,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/supabase-output.js";
import { noDataError } from "../../adapter/supabase-errors.js";

// ─── Derive helpers ──────────────────────────────────────────────

function maskJwtSecret(secret: string): string {
  if (!secret) return "****";
  if (secret.length <= 4) return secret;
  return "*".repeat(secret.length - 4) + secret.slice(-4);
}

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchPostgRESTConfig(
  ctx: ToolContext<SupabaseProvider>,
  projectRef: string,
): Promise<PostgRESTConfigResponse> {
  return ctx.provider.supabase.get<PostgRESTConfigResponse>(
    `/v1/projects/${projectRef}/postgrest`,
  );
}

async function fetchEdgeFunctions(
  ctx: ToolContext<SupabaseProvider>,
  projectRef: string,
): Promise<EdgeFunctionResponse[]> {
  return ctx.provider.supabase.get<EdgeFunctionResponse[]>(
    `/v1/projects/${projectRef}/functions`,
  );
}

async function fetchSecrets(
  ctx: ToolContext<SupabaseProvider>,
  projectRef: string,
): Promise<SecretResponse[]> {
  return ctx.provider.supabase.get<SecretResponse[]>(
    `/v1/projects/${projectRef}/secrets`,
  );
}

// ─── Handler ─────────────────────────────────────────────────────

export const jwtRotationScopeHandler= async (rawParams: Record<string, unknown>, ctx: ToolContext<SupabaseProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as JwtRotationScopeParams;

  // ── Step 1: Fetch data (Tier B — Promise.allSettled) ───────────
  const [r1, r2, r3] = await Promise.allSettled([
    fetchPostgRESTConfig(ctx, params.project_ref),
    fetchEdgeFunctions(ctx, params.project_ref),
    fetchSecrets(ctx, params.project_ref),
  ]);

  // CRITICAL: c1 and c2 must succeed
  if (r1.status === "rejected") throw r1.reason;
  if (r2.status === "rejected") throw r2.reason;

  const postgrestConfig = r1.value;
  const allFunctions = r2.value;

  if (!postgrestConfig) {
    throw noDataError("PostgRESTConfig", `project ${params.project_ref}`);
  }

  // ENRICHMENT: c3 degrades gracefully
  const secretsDegraded = r3.status === "rejected";
  const allSecrets: SecretResponse[] = r3.status === "fulfilled" ? r3.value : [];

  // ── Step 2: Transform ──────────────────────────────────────────

  // t1: Extract and mask jwt_secret
  const maskedSecret = maskJwtSecret(postgrestConfig.jwt_secret ?? "");

  // t2: Filter functions with verify_jwt === true, sort by name ASC
  const jwtFunctions = allFunctions
    .filter((f) => f.verify_jwt === true)
    .sort((a, b) => a.name.localeCompare(b.name));

  // t3: Filter secrets by name filter (case-insensitive), sort by name ASC
  const filter = (params.secret_name_filter ?? "JWT").toUpperCase();
  const jwtSecrets = allSecrets
    .filter((s) => s.name.toUpperCase().includes(filter))
    .sort((a, b) => a.name.localeCompare(b.name));

  // t4: Blast radius counts
  const jwtFunctionCount = jwtFunctions.length;
  const allFunctionsCount = allFunctions.length;
  const jwtSecretCount = jwtSecrets.length;

  // ── Step 3: Format output ──────────────────────────────────────

  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");

  const contextLine = `JWT rotation blast radius for project ${params.project_ref}: ${jwtFunctionCount} of ${allFunctionsCount} functions affected, ${jwtSecretCount} JWT-related secrets found`;

  // Section 1: KV_PAIRS — PostgREST JWT Configuration
  const kvLines = [
    `db_schema: ${postgrestConfig.db_schema}`,
    `db_extra_search_path: ${postgrestConfig.db_extra_search_path}`,
    `max_rows: ${String(postgrestConfig.max_rows)}`,
    `db_pool: ${String(postgrestConfig.db_pool)}`,
    `jwt_secret: ${maskedSecret}`,
    `jwt_signing_key_id: ${postgrestConfig.jwt_signing_key_id ?? "none"}`,
    `db_anon_role: ${postgrestConfig.db_anon_role}`,
  ].join("\n");

  // Section 2: TABLE — Edge Functions With JWT Verification Enabled
  const funcHeaders = ["Function Slug", "Name", "Status", "Version", "JWT Required"];
  const shownFunctions = jwtFunctions.slice(0, maxResults);
  const funcRows: Record<string, string>[] = shownFunctions.map((f) => ({
    "Function Slug": f.slug,
    "Name": f.name,
    "Status": f.status,
    "Version": String(f.version),
    "JWT Required": "true",
  }));
  const funcTable = jwtFunctions.length > 0
    ? formatCSV(funcHeaders, funcRows)
    : "(no edge functions with JWT verification enabled)";

  // Section 3: LIST — JWT-Related Secrets
  const secretList = jwtSecrets.length > 0
    ? jwtSecrets.map((s) => `- ${s.name}`).join("\n")
    : "(none)";

  const content = [
    contextLine,
    "",
    "## PostgREST JWT Configuration",
    kvLines,
    "",
    "## Edge Functions With JWT Verification Enabled",
    funcTable,
    "",
    "## JWT-Related Secrets",
    secretList,
  ].join("\n");

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, jwtFunctionCount, shownFunctions.length, 0,
  );

  // ── Step 4: Hints ──────────────────────────────────────────────

  const hints: string[] = [
    "Edge functions with verify_jwt=true will reject all tokens signed with the old JWT key immediately after rotation — they must be redeployed or reconfigured before the old key is revoked",
    "PostgREST uses the project JWT secret to verify API requests; after key rotation the PostgREST service requires a configuration reload to pick up the new secret",
    "Secrets whose names contain 'JWT' typically hold the signing key value used by custom application logic and must be updated alongside the auth service rotation",
  ];

  if (jwtFunctionCount > 0) {
    hints.push(
      `${jwtFunctionCount} edge function(s) have verify_jwt=true and will fail JWT authentication after rotation until redeployed with the new key configuration`,
    );
  }

  if (jwtFunctionCount === 0) {
    hints.push(
      "No edge functions require JWT verification — rotation blast radius is limited to the PostgREST configuration reload",
    );
  }

  if (jwtSecretCount > 0) {
    hints.push(
      `${jwtSecretCount} secret(s) with JWT-related names found — review and update these values after the signing key rotation completes`,
    );
  }

  if (secretsDegraded) {
    hints.push(
      "Secrets list could not be retrieved — JWT-related secrets section may be incomplete; verify manually after rotation",
    );
  }

  // ── Step 5: Return ─────────────────────────────────────────────

  return { content: trimmed, hints, pagination };
};

void JwtRotationScopeInput;
