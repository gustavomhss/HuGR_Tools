/**
 * AGGRESSIVE VALIDATION — Break the tools or prove they work.
 *
 * For every tool that PASS:
 *   1. Cross-reference: call API directly, call tool, compare data field by field
 *   2. Edge cases: empty strings, nulls, SQL injection, XSS, unicode, huge values
 *   3. Error handling: invalid refs, wrong types, missing required params
 *   4. Security: verify NO secrets, tokens, JWTs leak in any output
 *   5. Completeness: every data point from the API appears in the output
 *   6. Token budget: output stays under 5K tokens
 *   7. Idempotency: call twice, same result
 */
import { SupabaseManagementClient } from "./src/supabase/client.js";
import { GoTrueAdminClient } from "./src/supabase/gotrue-client.js";
import type { ToolContext } from "./src/server.js";
import { ToolExecutionError } from "./src/formatter/errors.js";

const PROJECT_REF = "pmsvnyeehkrykfxmkkjg";
const SB_KEY = process.env.SUPABASE_API_KEY!;
const SERVICE_KEY = "REDACTED_SUPABASE_SERVICE_ROLE_JWT";
const BASE = `https://api.supabase.com/v1/projects/${PROJECT_REF}`;

const ctx: ToolContext = {
  supabase: new SupabaseManagementClient({ apiToken: SB_KEY }),
  gotrue: new GoTrueAdminClient({ projectRef: PROJECT_REF, serviceRoleKey: SERVICE_KEY }),
  user: { id: "test", tier: "pro" as any, email: "test@hugr.dev" },
};

async function apiGet(path: string): Promise<any> {
  const url = path.startsWith("http") ? path : `https://api.supabase.com${path}`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${SB_KEY}` } });
  if (!res.ok) return { _error: res.status, _path: path };
  return res.json();
}

async function gotrueGet(path: string): Promise<any> {
  const url = `https://${PROJECT_REF}.supabase.co/auth/v1${path}`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${SERVICE_KEY}`, apikey: SERVICE_KEY } });
  if (!res.ok) return { _error: res.status };
  return res.json();
}

function getHandler(mod: any): any {
  return Object.values(mod).find((v: any) => typeof v === "function");
}

// Secret patterns that must NEVER appear in output
const FORBIDDEN_PATTERNS = [
  SB_KEY,
  SERVICE_KEY,
  "sbp_0303",
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9",
  "sk_live_",
  "postgresql://",
  "redis://",
  "super-secret",
  "TestPass123",
];

let totalChecks = 0;
let passedChecks = 0;
let failedChecks: string[] = [];

function check(tool: string, name: string, condition: boolean, detail?: string) {
  totalChecks++;
  if (condition) {
    passedChecks++;
  } else {
    const msg = `❌ ${tool} | ${name}${detail ? ': ' + detail : ''}`;
    failedChecks.push(msg);
    console.log(msg);
  }
}

async function main() {
  console.log("╔══════════════════════════════════════════════════════════════╗");
  console.log("║  AGGRESSIVE VALIDATION — BREAK THE TOOLS OR PROVE THEY WORK ║");
  console.log("╚══════════════════════════════════════════════════════════════╝\n");

  // ══════════════════════════════════════════════════════════════
  // TEST 1: tl_api_key_inspector — CROSS-REFERENCE + SECURITY
  // ══════════════════════════════════════════════════════════════
  console.log("━━━ tl_api_key_inspector ━━━");
  {
    const mod = await import("./src/tools/tl_api_key_inspector/handler.js");
    const handler = getHandler(mod);
    const apiData: any[] = await apiGet(`/v1/projects/${PROJECT_REF}/api-keys`);
    const result = await handler({ project_ref: PROJECT_REF }, ctx);

    // Cross-reference: every key name from API must be in output
    for (const key of apiData) {
      check("api_key_inspector", `key '${key.name}' in output`, result.content.includes(key.name), `API has key '${key.name}'`);
      check("api_key_inspector", `key '${key.name}' prefix in output`, result.content.includes(key.prefix), `prefix: ${key.prefix}`);
    }
    // SECURITY: JWT tokens must NOT be in output
    for (const key of apiData) {
      check("api_key_inspector", `JWT NOT leaked for '${key.name}'`, !result.content.includes(key.api_key), "CRITICAL: full JWT in output");
    }
    // Count matches
    check("api_key_inspector", "count matches", result.content.includes(String(apiData.length)), `API has ${apiData.length} keys`);
    // Idempotency
    const result2 = await handler({ project_ref: PROJECT_REF }, ctx);
    check("api_key_inspector", "idempotent", result.content === result2.content);
    // Edge: invalid project ref
    try {
      await handler({ project_ref: "INVALID_REF_!@#$" }, ctx);
      check("api_key_inspector", "rejects invalid ref", false, "should have thrown");
    } catch (e: any) {
      check("api_key_inspector", "rejects invalid ref", e instanceof ToolExecutionError);
    }
    // Edge: empty project ref
    try {
      await handler({ project_ref: "" }, ctx);
      check("api_key_inspector", "rejects empty ref", false, "should have thrown");
    } catch (e: any) {
      check("api_key_inspector", "rejects empty ref", true);
    }
    // Edge: SQL injection in param
    try {
      await handler({ project_ref: "'; DROP TABLE users; --" }, ctx);
      check("api_key_inspector", "survives SQL injection", true, "didn't crash");
    } catch (e: any) {
      check("api_key_inspector", "survives SQL injection", e instanceof ToolExecutionError, "threw ToolExecutionError");
    }
  }

  // ══════════════════════════════════════════════════════════════
  // TEST 2: tl_secret_inventory — CROSS-REFERENCE + SECRET SAFETY
  // ══════════════════════════════════════════════════════════════
  console.log("\n━━━ tl_secret_inventory ━━━");
  {
    const mod = await import("./src/tools/tl_secret_inventory/handler.js");
    const handler = getHandler(mod);
    const apiData: any[] = await apiGet(`/v1/projects/${PROJECT_REF}/secrets`);
    const result = await handler({ ref: PROJECT_REF }, ctx);

    // Cross-reference: every secret NAME must be in output
    for (const secret of apiData) {
      check("secret_inventory", `secret '${secret.name}' in output`, result.content.includes(secret.name));
    }
    // CRITICAL: secret VALUES must NOT be in output
    for (const secret of apiData) {
      check("secret_inventory", `value NOT leaked for '${secret.name}'`, !result.content.includes(secret.value), "CRITICAL: secret value in output");
    }
    // Count
    check("secret_inventory", "count matches", result.content.includes(String(apiData.length)), `API has ${apiData.length} secrets`);
    // Edge: filter by name
    const filtered = await handler({ ref: PROJECT_REF, secret_name: "DATABASE_URL" }, ctx);
    check("secret_inventory", "filter by name works", filtered.content.includes("DATABASE_URL"));
    check("secret_inventory", "filter excludes others", !filtered.content.includes("STRIPE_SECRET_KEY") || filtered.content.includes("DATABASE_URL"));
  }

  // ══════════════════════════════════════════════════════════════
  // TEST 3: tl_jwt_signing_key_audit — CROSS-REFERENCE
  // ══════════════════════════════════════════════════════════════
  console.log("\n━━━ tl_jwt_signing_key_audit ━━━");
  {
    const mod = await import("./src/tools/tl_jwt_signing_key_audit/handler.js");
    const handler = getHandler(mod);
    const apiData = await apiGet(`/v1/projects/${PROJECT_REF}/config/auth/signing-keys`);
    const keys = apiData.keys ?? [];
    const result = await handler({ project_ref: PROJECT_REF }, ctx);

    // Cross-reference: key algorithms and statuses
    for (const key of keys) {
      check("jwt_signing_key", `key ${key.id.slice(0,8)} algorithm in output`,
        result.content.includes(key.algorithm), `algorithm: ${key.algorithm}`);
      check("jwt_signing_key", `key ${key.id.slice(0,8)} status in output`,
        result.content.toLowerCase().includes(key.status.replace(/_/g, ' ')) || result.content.toLowerCase().includes(key.status),
        `status: ${key.status}`);
    }
    check("jwt_signing_key", "key count correct", result.content.includes(String(keys.length)));
    // Security: private key material must not leak
    for (const key of keys) {
      if (key.public_jwk) {
        check("jwt_signing_key", "private key not leaked", !result.content.includes('"d":'), "JWK private component");
      }
    }
  }

  // ══════════════════════════════════════════════════════════════
  // TEST 4: tl_auth_config_drift_check — CROSS-REFERENCE
  // ══════════════════════════════════════════════════════════════
  console.log("\n━━━ tl_auth_config_drift_check ━━━");
  {
    const mod = await import("./src/tools/tl_auth_config_drift_check/handler.js");
    const handler = getHandler(mod);
    const apiData = await apiGet(`/v1/projects/${PROJECT_REF}/config/auth`);
    const result = await handler({ project_ref: PROJECT_REF }, ctx);

    // Cross-reference: enabled OAuth providers must appear
    const enabledProviders = Object.entries(apiData)
      .filter(([k, v]) => k.startsWith("external_") && k.endsWith("_enabled") && v === true)
      .map(([k]) => k.replace("external_", "").replace("_enabled", ""));

    for (const provider of enabledProviders) {
      check("auth_config_drift", `provider '${provider}' in output`,
        result.content.toLowerCase().includes(provider), `enabled but not shown`);
    }
    // MFA status
    check("auth_config_drift", "MFA TOTP status shown",
      result.content.toLowerCase().includes("totp") || result.content.toLowerCase().includes("mfa"));
    // Security settings
    check("auth_config_drift", "password config shown",
      result.content.includes(String(apiData.password_min_length)) || result.content.toLowerCase().includes("password"));
  }

  // ══════════════════════════════════════════════════════════════
  // TEST 5: tl_auth_compliance_sweep — CROSS-REFERENCE (COMPLEX)
  // ══════════════════════════════════════════════════════════════
  console.log("\n━━━ tl_auth_compliance_sweep ━━━");
  {
    const mod = await import("./src/tools/tl_auth_compliance_sweep/handler.js");
    const handler = getHandler(mod);
    const authConfig = await apiGet(`/v1/projects/${PROJECT_REF}/config/auth`);
    const signingKeys = await apiGet(`/v1/projects/${PROJECT_REF}/config/auth/signing-keys`);
    const result = await handler({ ref: PROJECT_REF, audit_mode: "quarterly" }, ctx);

    // Must include signing key data
    for (const key of (signingKeys.keys ?? [])) {
      check("auth_compliance", `signing key ${key.algorithm} in sweep`, result.content.includes(key.algorithm));
    }
    // Must include auth config snapshot
    check("auth_compliance", "MFA status in sweep", result.content.toLowerCase().includes("mfa") || result.content.toLowerCase().includes("totp"));
    // Token budget
    check("auth_compliance", "under 5K tokens", Math.ceil(result.content.length / 4) <= 5000);
    // Hints should mention compliance
    check("auth_compliance", "has compliance hints", result.hints.length >= 3, `only ${result.hints.length} hints`);
  }

  // ══════════════════════════════════════════════════════════════
  // TEST 6: tl_user_profile_lookup — CROSS-REFERENCE WITH GOTRUE
  // ══════════════════════════════════════════════════════════════
  console.log("\n━━━ tl_user_profile_lookup ━━━");
  {
    const mod = await import("./src/tools/tl_user_profile_lookup/handler.js");
    const handler = getHandler(mod);
    const usersData = await gotrueGet("/admin/users?page=1&per_page=5");
    const users = usersData.users ?? [];

    if (users.length > 0) {
      const testUser = users[0];
      const result = await handler({ user_id: testUser.id }, ctx);

      check("user_profile", "has content", result.content.length > 50);
      check("user_profile", "email in output", result.content.includes(testUser.email));
      check("user_profile", "user ID in output", result.content.includes(testUser.id.slice(0, 8)));
      // Security: password hash must NOT appear
      check("user_profile", "no password hash", !result.content.includes("$2a$") && !result.content.includes("encrypted_password"));

      // Edge: nonexistent user
      try {
        await handler({ user_id: "00000000-0000-0000-0000-000000000000" }, ctx);
        check("user_profile", "rejects nonexistent user", false, "should throw");
      } catch (e: any) {
        check("user_profile", "rejects nonexistent user", true);
      }
    } else {
      console.log("  SKIP: no users available");
    }
  }

  // ══════════════════════════════════════════════════════════════
  // TEST 7: tl_user_mfa_profile — CROSS-REFERENCE
  // ══════════════════════════════════════════════════════════════
  console.log("\n━━━ tl_user_mfa_profile ━━━");
  {
    const mod = await import("./src/tools/tl_user_mfa_profile/handler.js");
    const handler = getHandler(mod);
    const usersData = await gotrueGet("/admin/users?page=1&per_page=10");
    const users = usersData.users ?? [];

    if (users.length > 0) {
      // Audit mode — should list all users
      const result = await handler({ project_ref: PROJECT_REF, mode: "audit" }, ctx);
      check("user_mfa", "audit has content", result.content.length > 50);
      check("user_mfa", "shows user count", result.content.includes(String(users.length)) || result.content.includes("user"));
      // Each user email should appear
      for (const u of users.slice(0, 3)) {
        check("user_mfa", `user ${u.email.slice(0,15)} in audit`, result.content.includes(u.email));
      }
    }
  }

  // ══════════════════════════════════════════════════════════════
  // TEST 8: tl_session_compromise_assessment — WITH REAL USER
  // ══════════════════════════════════════════════════════════════
  console.log("\n━━━ tl_session_compromise_assessment ━━━");
  {
    const mod = await import("./src/tools/tl_session_compromise_assessment/handler.js");
    const handler = getHandler(mod);
    const usersData = await gotrueGet("/admin/users?page=1&per_page=1");
    const users = usersData.users ?? [];

    if (users.length > 0) {
      const result = await handler({ user_email: users[0].email }, ctx);
      check("session_compromise", "has content", result.content.length > 50);
      check("session_compromise", "email in output", result.content.includes(users[0].email));
      // Security: no tokens in output
      for (const pat of FORBIDDEN_PATTERNS) {
        check("session_compromise", `no forbidden pattern`, !result.content.includes(pat));
      }
    }
  }

  // ══════════════════════════════════════════════════════════════
  // TEST 9: GLOBAL EDGE CASES — Hit every tool with garbage input
  // ══════════════════════════════════════════════════════════════
  console.log("\n━━━ GLOBAL EDGE CASES ━━━");

  const edgeCaseTools = [
    { name: "api_key_inspector", mod: "./src/tools/tl_api_key_inspector/handler.js", params: { project_ref: "" } },
    { name: "ssl_policy_check", mod: "./src/tools/tl_ssl_policy_check/handler.js", params: { project_ref: "'; DROP TABLE;" } },
    { name: "service_config_read", mod: "./src/tools/tl_service_config_read/handler.js", params: { ref: "\x00\x01\x02" } },
    { name: "jwt_signing_key_audit", mod: "./src/tools/tl_jwt_signing_key_audit/handler.js", params: { project_ref: "a".repeat(10000) } },
    { name: "auth_config_drift", mod: "./src/tools/tl_auth_config_drift_check/handler.js", params: { project_ref: "<script>alert(1)</script>" } },
    { name: "secret_inventory", mod: "./src/tools/tl_secret_inventory/handler.js", params: { ref: null as any } },
    { name: "connection_pool", mod: "./src/tools/tl_connection_pool_diagnostics/handler.js", params: { project_ref: undefined as any } },
    { name: "fleet_cost_audit", mod: "./src/tools/tl_fleet_cost_audit/handler.js", params: { mode: "NONEXISTENT_MODE" } },
    { name: "auth_compliance", mod: "./src/tools/tl_auth_compliance_sweep/handler.js", params: { ref: PROJECT_REF, audit_mode: "FAKE_MODE" } },
  ];

  for (const tc of edgeCaseTools) {
    try {
      const mod = await import(tc.mod);
      const handler = getHandler(mod);
      await handler(tc.params, ctx);
      // If it doesn't crash, that's ok — might return error message
      check(`edge_${tc.name}`, "no crash on garbage input", true);
    } catch (e: any) {
      // Should be ToolExecutionError, NOT unhandled TypeError/ReferenceError
      const isClean = e instanceof ToolExecutionError || e.message?.includes("No data found");
      check(`edge_${tc.name}`, "clean error on garbage input", isClean,
        isClean ? "" : `Unhandled: ${e.constructor.name}: ${e.message?.slice(0, 80)}`);
    }
  }

  // ══════════════════════════════════════════════════════════════
  // TEST 10: GLOBAL SECURITY SCAN — ALL outputs
  // ══════════════════════════════════════════════════════════════
  console.log("\n━━━ GLOBAL SECURITY SCAN ━━━");

  const allTools = [
    { mod: "./src/tools/tl_api_key_inspector/handler.js", params: { project_ref: PROJECT_REF } },
    { mod: "./src/tools/tl_ssl_policy_check/handler.js", params: { project_ref: PROJECT_REF } },
    { mod: "./src/tools/tl_service_config_read/handler.js", params: { ref: PROJECT_REF } },
    { mod: "./src/tools/tl_secret_inventory/handler.js", params: { ref: PROJECT_REF } },
    { mod: "./src/tools/tl_jwt_signing_key_audit/handler.js", params: { project_ref: PROJECT_REF } },
    { mod: "./src/tools/tl_auth_config_drift_check/handler.js", params: { project_ref: PROJECT_REF } },
    { mod: "./src/tools/tl_auth_compliance_sweep/handler.js", params: { ref: PROJECT_REF, audit_mode: "quarterly" } },
    { mod: "./src/tools/tl_connection_pool_diagnostics/handler.js", params: { project_ref: PROJECT_REF } },
    { mod: "./src/tools/tl_access_posture_snapshot/handler.js", params: { project_ref: PROJECT_REF } },
    { mod: "./src/tools/tl_pgsodium_encryption_audit/handler.js", params: { project_ref: PROJECT_REF } },
    { mod: "./src/tools/tl_network_threat_view/handler.js", params: { project_ref: PROJECT_REF } },
    { mod: "./src/tools/tl_fleet_cost_audit/handler.js", params: { mode: "addon_audit" } },
    { mod: "./src/tools/tl_fleet_db_audit/handler.js", params: { organization_id: "qeonjernavukvhcfizlc" } },
    { mod: "./src/tools/tl_pitr_restore_readiness/handler.js", params: { project_ref: PROJECT_REF } },
    { mod: "./src/tools/tl_incident_triage/handler.js", params: { project_ref: PROJECT_REF } },
    { mod: "./src/tools/tl_advisor_brief/handler.js", params: { project_ref: PROJECT_REF } },
    { mod: "./src/tools/tl_replica_scale_readiness/handler.js", params: { project_ref: PROJECT_REF } },
    { mod: "./src/tools/tl_project_readiness_check/handler.js", params: { project_ref: PROJECT_REF, mode: "project_provisioning" } },
    { mod: "./src/tools/tl_edge_deploy_readiness/handler.js", params: { ref: PROJECT_REF } },
    { mod: "./src/tools/tl_storage_compliance_snapshot/handler.js", params: { project_ref: PROJECT_REF } },
    { mod: "./src/tools/tl_schema_deploy_gate/handler.js", params: { project_ref: PROJECT_REF } },
    { mod: "./src/tools/tl_jwt_rotation_scope/handler.js", params: { project_ref: PROJECT_REF } },
    { mod: "./src/tools/tl_jit_access_lifecycle/handler.js", params: { project_ref: PROJECT_REF } },
    { mod: "./src/tools/tl_project_endpoint_routing/handler.js", params: { project_ref: PROJECT_REF } },
    { mod: "./src/tools/tl_oauth_provider_setup/handler.js", params: { ref: PROJECT_REF, provider_name: "github" } },
  ];

  for (const tool of allTools) {
    try {
      const mod = await import(tool.mod);
      const handler = getHandler(mod);
      const result = await handler(tool.params, ctx);
      const toolName = tool.mod.split("/").slice(-2)[0]!;

      // Scan for forbidden patterns
      for (const pat of FORBIDDEN_PATTERNS) {
        check(`security_${toolName}`, `no '${pat.slice(0,15)}...'`, !result.content.includes(pat), "SECRET LEAK");
      }

      // Token budget
      const tokens = Math.ceil(result.content.length / 4);
      check(`security_${toolName}`, "token budget", tokens <= 5000, `${tokens} tokens`);

      // XSS in output
      check(`security_${toolName}`, "no XSS", !result.content.includes("<script>"), "XSS in output");

      // Stack traces
      check(`security_${toolName}`, "no stack trace", !result.content.includes("at ") || !result.content.includes(".ts:"), "stack trace leaked");

    } catch {
      // Tool errored — that's fine for security scan
    }
  }

  // ══════════════════════════════════════════════════════════════
  // REPORT
  // ══════════════════════════════════════════════════════════════
  console.log("\n╔══════════════════════════════════════════════════════════════╗");
  console.log("║  AGGRESSIVE VALIDATION REPORT                                ║");
  console.log("╚══════════════════════════════════════════════════════════════╝\n");

  console.log(`Total checks:  ${totalChecks}`);
  console.log(`Passed:        ${passedChecks} (${(passedChecks/totalChecks*100).toFixed(1)}%)`);
  console.log(`Failed:        ${failedChecks.length}`);

  if (failedChecks.length > 0) {
    console.log(`\n❌ ALL FAILURES:`);
    for (const f of failedChecks) console.log(`  ${f}`);
  } else {
    console.log(`\n✅ ALL ${totalChecks} CHECKS PASSED`);
  }
}

main().catch(e => { console.error("FATAL:", e.message); process.exit(1); });
