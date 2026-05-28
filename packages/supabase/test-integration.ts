import { SupabaseManagementClient } from "./src/supabase/client.js";
import type { ToolContext } from "./src/server.js";

const PROJECT_REF = "pmsvnyeehkrykfxmkkjg";
const ctx: ToolContext = {
  supabase: new SupabaseManagementClient({ 
    apiToken: process.env.SUPABASE_API_KEY! 
  }),
  user: { id: "test", tier: "pro" as any, email: "test@test.com" },
};

async function testTool(name: string, mod: any, params: Record<string, unknown>) {
  try {
    const handler = Object.values(mod).find((v: any) => typeof v === "function") as any;
    if (!handler) { console.log(`❌ ${name}: no handler found`); return; }
    const result = await handler(params, ctx);
    const len = result.content?.length ?? 0;
    const hints = result.hints?.length ?? 0;
    const hasSecrets = /sbp_|sk_|secret_key|api_key=sbp/i.test(result.content);
    console.log(`${hasSecrets ? '🔴' : '✅'} ${name}: ${len} chars, ${hints} hints${hasSecrets ? ' ⚠️ SECRET LEAK!' : ''}`);
    if (len < 50) console.log(`   ⚠️ Short output: "${result.content?.slice(0, 100)}"`);
  } catch (err: any) {
    console.log(`❌ ${name}: ${err.message?.slice(0, 120)}`);
  }
}

async function main() {
  console.log("=== L3: REAL API TESTS ===\n");
  
  // Tier A (simple)
  const apiKey = await import("./src/tools/tl_api_key_inspector/handler.js");
  await testTool("tl_api_key_inspector", apiKey, { project_ref: PROJECT_REF });

  const sso = await import("./src/tools/tl_sso_provider_status/handler.js");
  await testTool("tl_sso_provider_status", sso, { project_ref: PROJECT_REF, mode: "inventory" });

  const serviceConfig = await import("./src/tools/tl_service_config_read/handler.js");
  await testTool("tl_service_config_read", serviceConfig, { ref: PROJECT_REF });

  const projectReady = await import("./src/tools/tl_project_readiness_check/handler.js");
  await testTool("tl_project_readiness_check", projectReady, { project_ref: PROJECT_REF, mode: "project_provisioning" });

  const ssl = await import("./src/tools/tl_ssl_policy_check/handler.js");
  await testTool("tl_ssl_policy_check", ssl, { project_ref: PROJECT_REF });

  // Tier B (medium)
  const jwtAudit = await import("./src/tools/tl_jwt_signing_key_audit/handler.js");
  await testTool("tl_jwt_signing_key_audit", jwtAudit, { project_ref: PROJECT_REF });

  const authConfig = await import("./src/tools/tl_auth_config_drift_check/handler.js");
  await testTool("tl_auth_config_drift_check", authConfig, { project_ref: PROJECT_REF });

  const secretInv = await import("./src/tools/tl_secret_inventory/handler.js");
  await testTool("tl_secret_inventory", secretInv, { ref: PROJECT_REF });

  // Tier C (complex)
  const authSweep = await import("./src/tools/tl_auth_compliance_sweep/handler.js");
  await testTool("tl_auth_compliance_sweep", authSweep, { ref: PROJECT_REF, audit_mode: "quarterly" });

  const accessPosture = await import("./src/tools/tl_access_posture_snapshot/handler.js");
  await testTool("tl_access_posture_snapshot", accessPosture, { project_ref: PROJECT_REF });
  
  console.log("\n=== DONE ===");
}

main().catch(e => console.error("FATAL:", e.message));
