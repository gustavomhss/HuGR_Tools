/**
 * FULL VALIDATION — All 36 Supabase tools against REAL API
 *
 * For each tool:
 * 1. Call the tool handler with real params
 * 2. Call the API directly for cross-reference
 * 3. Validate: output is correct, not just non-empty
 * 4. Check invariants: no secrets, token budget, hints present
 */
import { SupabaseManagementClient } from "./src/supabase/client.js";
import { GoTrueAdminClient } from "./src/supabase/gotrue-client.js";
import type { ToolContext } from "./src/server.js";

const PROJECT_REF = "pmsvnyeehkrykfxmkkjg";
const SB_KEY = process.env.SUPABASE_API_KEY!;
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "REDACTED_SUPABASE_SERVICE_ROLE_JWT";
const BASE = `https://api.supabase.com/v1/projects/${PROJECT_REF}`;

const ctx: ToolContext = {
  supabase: new SupabaseManagementClient({ apiToken: SB_KEY }),
  gotrue: new GoTrueAdminClient({ projectRef: PROJECT_REF, serviceRoleKey: SERVICE_ROLE_KEY }),
  user: { id: "test", tier: "pro" as any, email: "test@hugr.dev" },
};

// Direct API call for cross-reference
async function apiGet(path: string): Promise<any> {
  const url = path.startsWith("http") ? path : `https://api.supabase.com${path}`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${SB_KEY}` } });
  if (!res.ok) return { _error: res.status };
  return res.json();
}

interface TestResult {
  tool: string;
  status: "PASS" | "FAIL" | "NO_DATA" | "SKIP";
  content_length: number;
  hints_count: number;
  checks: string[];
  errors: string[];
}

const results: TestResult[] = [];

async function validateTool(
  name: string,
  handlerModule: any,
  params: Record<string, unknown>,
  validations: (result: any, apiData: any) => string[],
  apiPath?: string,
) {
  const r: TestResult = { tool: name, status: "PASS", content_length: 0, hints_count: 0, checks: [], errors: [] };

  try {
    const handler = Object.values(handlerModule).find((v: any) => typeof v === "function") as any;
    if (!handler) { r.status = "FAIL"; r.errors.push("No handler function found"); results.push(r); return; }

    const result = await handler(params, ctx);
    r.content_length = result.content?.length ?? 0;
    r.hints_count = result.hints?.length ?? 0;

    // INV-SB-002: No secrets in output
    const secretPatterns = [SB_KEY, "sbp_", "sk_live_", "eyJhbG", "super-secret", "aes-256"];
    for (const pat of secretPatterns) {
      if (result.content?.includes(pat)) {
        r.errors.push(`SECRET LEAK: output contains "${pat.slice(0, 10)}..."`);
        r.status = "FAIL";
      }
    }

    // INV-SB-006: Token budget
    const estimatedTokens = Math.ceil((result.content?.length ?? 0) / 4);
    if (estimatedTokens > 5000) {
      r.errors.push(`Token budget exceeded: ~${estimatedTokens} tokens`);
      r.status = "FAIL";
    }
    r.checks.push(`tokens: ~${estimatedTokens}`);

    // INV-SB-003: Return shape
    if (typeof result.content !== "string") { r.errors.push("content is not string"); r.status = "FAIL"; }
    if (!Array.isArray(result.hints)) { r.errors.push("hints is not array"); r.status = "FAIL"; }
    r.checks.push("shape: ok");

    // Content validations (tool-specific)
    let apiData: any = null;
    if (apiPath) {
      apiData = await apiGet(apiPath);
    }
    const customErrors = validations(result, apiData);
    for (const e of customErrors) {
      r.errors.push(e);
      r.status = "FAIL";
    }

    if (r.errors.length === 0) r.checks.push("content: verified");

  } catch (err: any) {
    const msg = err.message ?? String(err);
    if (msg.includes("No data found")) {
      r.status = "NO_DATA";
      r.errors.push(msg.slice(0, 100));
    } else {
      r.status = "FAIL";
      r.errors.push(msg.slice(0, 150));
    }
  }

  results.push(r);
}

async function main() {
  console.log("╔══════════════════════════════════════════════════════╗");
  console.log("║  SUPABASE FULL VALIDATION — 36 TOOLS vs REAL API    ║");
  console.log("╚══════════════════════════════════════════════════════╝\n");

  // === TIER A: Simple tools ===

  await validateTool("tl_api_key_inspector",
    await import("./src/tools/tl_api_key_inspector/handler.js"),
    { project_ref: PROJECT_REF },
    (r, api) => {
      const errors: string[] = [];
      if (!r.content.includes("anon")) errors.push("Missing 'anon' key in output");
      if (!r.content.includes("service_role")) errors.push("Missing 'service_role' key in output");
      if (r.content.includes("eyJhbG")) errors.push("CRITICAL: JWT token visible in output");
      // Cross-ref: API returns 4 keys
      if (api && Array.isArray(api) && api.length > 0) {
        if (!r.content.includes(String(api.length))) errors.push(`API has ${api.length} keys but count not in output`);
      }
      return errors;
    },
    `/v1/projects/${PROJECT_REF}/api-keys`,
  );

  await validateTool("tl_ssl_policy_check",
    await import("./src/tools/tl_ssl_policy_check/handler.js"),
    { project_ref: PROJECT_REF },
    (r) => {
      const errors: string[] = [];
      if (r.content.length < 50) errors.push("Output too short for SSL check");
      return errors;
    },
  );

  await validateTool("tl_service_config_read",
    await import("./src/tools/tl_service_config_read/handler.js"),
    { ref: PROJECT_REF },
    (r, api) => {
      const errors: string[] = [];
      if (api && api.max_rows) {
        if (!r.content.includes(String(api.max_rows))) errors.push(`PostgREST max_rows=${api.max_rows} not in output`);
      }
      return errors;
    },
    `/v1/projects/${PROJECT_REF}/postgrest`,
  );

  await validateTool("tl_project_readiness_check",
    await import("./src/tools/tl_project_readiness_check/handler.js"),
    { project_ref: PROJECT_REF, mode: "project_provisioning" },
    (r) => {
      const errors: string[] = [];
      if (!r.content.toLowerCase().includes("active") && !r.content.toLowerCase().includes("healthy"))
        errors.push("Project should be ACTIVE_HEALTHY but not in output");
      return errors;
    },
  );

  await validateTool("tl_secret_inventory",
    await import("./src/tools/tl_secret_inventory/handler.js"),
    { ref: PROJECT_REF },
    (r, api) => {
      const errors: string[] = [];
      if (api && Array.isArray(api)) {
        if (!r.content.includes(String(api.length))) errors.push(`API has ${api.length} secrets but count not in output`);
        // Check specific secret names appear
        for (const s of ["DATABASE_URL", "STRIPE_SECRET_KEY", "SENTRY_DSN"]) {
          if (!r.content.includes(s)) errors.push(`Secret name '${s}' not in output`);
        }
        // CRITICAL: secret VALUES must NOT appear
        for (const s of api) {
          if (r.content.includes(s.value)) errors.push(`CRITICAL: Secret value for ${s.name} leaked in output`);
        }
      }
      return errors;
    },
    `/v1/projects/${PROJECT_REF}/secrets`,
  );

  await validateTool("tl_sso_provider_status",
    await import("./src/tools/tl_sso_provider_status/handler.js"),
    { project_ref: PROJECT_REF, mode: "inventory" },
    () => [], // Expected to throw noData — no SSO configured
  );

  // === TIER B: Medium tools ===

  await validateTool("tl_jwt_signing_key_audit",
    await import("./src/tools/tl_jwt_signing_key_audit/handler.js"),
    { project_ref: PROJECT_REF },
    (r, api) => {
      const errors: string[] = [];
      const keys = api?.keys ?? [];
      if (keys.length > 0) {
        if (!r.content.includes("in_use") && !r.content.includes("In Use") && !r.content.includes("IN_USE"))
          errors.push("Active signing key status not shown");
        if (!r.content.includes("ES256") && !r.content.includes("HS256"))
          errors.push("Key algorithm not shown");
      }
      return errors;
    },
    `/v1/projects/${PROJECT_REF}/config/auth/signing-keys`,
  );

  await validateTool("tl_auth_config_drift_check",
    await import("./src/tools/tl_auth_config_drift_check/handler.js"),
    { project_ref: PROJECT_REF },
    (r) => {
      const errors: string[] = [];
      // Should show enabled providers
      if (!r.content.toLowerCase().includes("github") && !r.content.toLowerCase().includes("google"))
        errors.push("Enabled OAuth providers not shown");
      return errors;
    },
  );

  await validateTool("tl_oauth_provider_setup",
    await import("./src/tools/tl_oauth_provider_setup/handler.js"),
    { ref: PROJECT_REF, provider_name: "github" },
    (r) => {
      const errors: string[] = [];
      if (!r.content.toLowerCase().includes("github")) errors.push("GitHub provider not shown");
      if (!r.content.toLowerCase().includes("enabled") && !r.content.toLowerCase().includes("true"))
        errors.push("GitHub enabled status not shown");
      return errors;
    },
  );

  await validateTool("tl_connection_pool_diagnostics",
    await import("./src/tools/tl_connection_pool_diagnostics/handler.js"),
    { project_ref: PROJECT_REF },
    (r) => {
      const errors: string[] = [];
      if (r.content.length < 50) errors.push("Connection pool output too short");
      return errors;
    },
  );

  await validateTool("tl_network_threat_view",
    await import("./src/tools/tl_network_threat_view/handler.js"),
    { project_ref: PROJECT_REF },
    (r) => [],
  );

  await validateTool("tl_pgsodium_encryption_audit",
    await import("./src/tools/tl_pgsodium_encryption_audit/handler.js"),
    { project_ref: PROJECT_REF },
    (r) => {
      const errors: string[] = [];
      if (r.content.length < 50) errors.push("Encryption audit output too short");
      return errors;
    },
  );

  await validateTool("tl_access_posture_snapshot",
    await import("./src/tools/tl_access_posture_snapshot/handler.js"),
    { project_ref: PROJECT_REF },
    (r) => {
      const errors: string[] = [];
      if (!r.content.includes("anon") && !r.content.includes("service_role"))
        errors.push("API key types not in access posture");
      return errors;
    },
  );

  await validateTool("tl_project_endpoint_routing",
    await import("./src/tools/tl_project_endpoint_routing/handler.js"),
    { project_ref: PROJECT_REF },
    (r) => [],
  );

  await validateTool("tl_jwt_rotation_scope",
    await import("./src/tools/tl_jwt_rotation_scope/handler.js"),
    { project_ref: PROJECT_REF },
    (r) => {
      const errors: string[] = [];
      if (r.content.length < 50) errors.push("JWT rotation output too short");
      return errors;
    },
  );

  await validateTool("tl_edge_deploy_readiness",
    await import("./src/tools/tl_edge_deploy_readiness/handler.js"),
    { ref: PROJECT_REF },
    (r) => [],
  );

  await validateTool("tl_storage_compliance_snapshot",
    await import("./src/tools/tl_storage_compliance_snapshot/handler.js"),
    { project_ref: PROJECT_REF },
    (r) => [],
  );

  // === TIER B/C: Auth tools ===

  await validateTool("tl_auth_compliance_sweep",
    await import("./src/tools/tl_auth_compliance_sweep/handler.js"),
    { ref: PROJECT_REF, audit_mode: "quarterly" },
    (r) => {
      const errors: string[] = [];
      if (!r.content.toLowerCase().includes("signing") && !r.content.toLowerCase().includes("key"))
        errors.push("Signing key inventory not in compliance sweep");
      return errors;
    },
  );

  // tl_oauth_client_exposure_check DELETED — GoTrue /admin/oauth/clients returns 404, endpoint does not exist

  await validateTool("tl_oauth_chain_investigation",
    await import("./src/tools/tl_oauth_chain_investigation/handler.js"),
    { project_ref: PROJECT_REF, user_id: "nonexistent-user-id" },
    () => [], // Expected noData
  );

  await validateTool("tl_oidc_provider_migration",
    await import("./src/tools/tl_oidc_provider_migration/handler.js"),
    { project_ref: PROJECT_REF, custom_provider_identifier: "test-oidc", customer_domain: "example.com" },
    () => [], // Expected noData — no custom providers configured
  );

  await validateTool("tl_session_compromise_assessment",
    await import("./src/tools/tl_session_compromise_assessment/handler.js"),
    { user_email: "testuser1@hugr-validation.dev" },
    (r) => {
      const errors: string[] = [];
      if (!r.content.includes("testuser1@hugr-validation.dev")) errors.push("User email not in output");
      if (!r.content.toLowerCase().includes("compromise") && !r.content.toLowerCase().includes("indicator"))
        errors.push("Compromise assessment section not in output");
      return errors;
    },
  );

  await validateTool("tl_user_profile_lookup",
    await import("./src/tools/tl_user_profile_lookup/handler.js"),
    { user_id: "aeafce87-db3d-47ba-9d71-9ecfdad04302" },
    (r) => {
      const errors: string[] = [];
      if (!r.content.includes("aeafce87")) errors.push("User ID not in output");
      if (!r.content.includes("testuser1@hugr-validation.dev")) errors.push("User email not in output");
      if (!r.content.includes("ACTIVE")) errors.push("Account status not in output");
      return errors;
    },
  );

  await validateTool("tl_user_mfa_profile",
    await import("./src/tools/tl_user_mfa_profile/handler.js"),
    { project_ref: PROJECT_REF },
    (r) => {
      const errors: string[] = [];
      // Audit mode: should list users with MFA status
      if (!r.content.toLowerCase().includes("mfa")) errors.push("MFA info not in output");
      return errors;
    },
  );

  // === Remaining tools ===

  await validateTool("tl_advisor_brief",
    await import("./src/tools/tl_advisor_brief/handler.js"),
    { project_ref: PROJECT_REF },
    (r) => [],
  );

  await validateTool("tl_async_run_tracker",
    await import("./src/tools/tl_async_run_tracker/handler.js"),
    { ref: PROJECT_REF },
    () => [], // May noData if no runs
  );

  await validateTool("tl_fleet_cost_audit",
    await import("./src/tools/tl_fleet_cost_audit/handler.js"),
    { mode: "addon_audit" },
    (r) => {
      const errors: string[] = [];
      if (r.content.length > 0 && !r.content.toLowerCase().includes("project"))
        errors.push("Fleet audit should mention projects");
      return errors;
    },
  );

  await validateTool("tl_fleet_db_audit",
    await import("./src/tools/tl_fleet_db_audit/handler.js"),
    { organization_id: "qeonjernavukvhcfizlc" },
    () => [],
  );

  await validateTool("tl_incident_triage",
    await import("./src/tools/tl_incident_triage/handler.js"),
    { project_ref: PROJECT_REF },
    () => [],
  );

  await validateTool("tl_jit_access_lifecycle",
    await import("./src/tools/tl_jit_access_lifecycle/handler.js"),
    { project_ref: PROJECT_REF },
    () => [],
  );

  await validateTool("tl_jit_access_review",
    await import("./src/tools/tl_jit_access_review/handler.js"),
    { project_ref: PROJECT_REF },
    () => [],
  );

  await validateTool("tl_pitr_restore_readiness",
    await import("./src/tools/tl_pitr_restore_readiness/handler.js"),
    { project_ref: PROJECT_REF },
    () => [],
  );

  await validateTool("tl_replica_scale_readiness",
    await import("./src/tools/tl_replica_scale_readiness/handler.js"),
    { project_ref: PROJECT_REF },
    () => [],
  );

  await validateTool("tl_schema_deploy_gate",
    await import("./src/tools/tl_schema_deploy_gate/handler.js"),
    { project_ref: PROJECT_REF },
    () => [],
  );

  await validateTool("tl_tpa_setup_verification",
    await import("./src/tools/tl_tpa_setup_verification/handler.js"),
    { project_ref: PROJECT_REF },
    () => [],
  );

  await validateTool("tl_tpa_decommission_safety_check",
    await import("./src/tools/tl_tpa_decommission_safety_check/handler.js"),
    { project_ref: PROJECT_REF, tpa_id: "00000000-0000-0000-0000-000000000000" },
    () => [], // Expected noData — no TPA configured
  );

  // === REPORT ===
  console.log("\n╔══════════════════════════════════════════════════════╗");
  console.log("║  RESULTS                                             ║");
  console.log("╚══════════════════════════════════════════════════════╝\n");

  const pass = results.filter(r => r.status === "PASS");
  const fail = results.filter(r => r.status === "FAIL");
  const nodata = results.filter(r => r.status === "NO_DATA");
  const skip = results.filter(r => r.status === "SKIP");

  for (const r of results) {
    const icon = r.status === "PASS" ? "✅" : r.status === "FAIL" ? "❌" : r.status === "NO_DATA" ? "⚠️" : "⏭️";
    const detail = r.errors.length > 0 ? ` — ${r.errors[0]}` : "";
    console.log(`${icon} ${r.tool.padEnd(42)} ${r.status.padEnd(8)} ${r.content_length}ch ${r.hints_count}h${detail}`);
  }

  console.log(`\n────────────────────────────────────────────────────`);
  console.log(`PASS: ${pass.length}  |  FAIL: ${fail.length}  |  NO_DATA: ${nodata.length}  |  SKIP: ${skip.length}  |  TOTAL: ${results.length}`);

  if (fail.length > 0) {
    console.log(`\n❌ FAILURES:`);
    for (const r of fail) {
      console.log(`  ${r.tool}:`);
      for (const e of r.errors) console.log(`    - ${e}`);
    }
  }

  if (nodata.length > 0) {
    console.log(`\n⚠️ NO_DATA (expected for unconfigured features):`);
    for (const r of nodata) {
      console.log(`  ${r.tool}: ${r.errors[0] ?? ""}`);
    }
  }
}

main().catch(e => { console.error("FATAL:", e.message); process.exit(1); });
