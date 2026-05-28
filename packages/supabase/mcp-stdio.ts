#!/usr/bin/env npx tsx
/**
 * Supabase MCP Server — stdio transport for Claude Code integration.
 *
 * Usage:
 *   SUPABASE_ACCESS_TOKEN=xxx npx tsx mcp-stdio.ts
 *
 * Register with Claude Code:
 *   claude mcp add supabase -- npx tsx /path/to/mcp-stdio.ts
 */

import * as readline from "node:readline";
import { registerTool, handleRequest } from "./src/server.js";

// Import all 35 tool handlers
import { accessPostureSnapshotHandler } from "./src/tools/tl_access_posture_snapshot/handler.js";
import { advisorBriefHandler } from "./src/tools/tl_advisor_brief/handler.js";
import { apiKeyInspectorHandler } from "./src/tools/tl_api_key_inspector/handler.js";
import { asyncRunTrackerHandler } from "./src/tools/tl_async_run_tracker/handler.js";
import { authComplianceSweepHandler } from "./src/tools/tl_auth_compliance_sweep/handler.js";
import { authConfigDriftCheckHandler } from "./src/tools/tl_auth_config_drift_check/handler.js";
import { connectionPoolDiagnosticsHandler } from "./src/tools/tl_connection_pool_diagnostics/handler.js";
import { edgeDeployReadinessHandler } from "./src/tools/tl_edge_deploy_readiness/handler.js";
import { fleetCostAuditHandler } from "./src/tools/tl_fleet_cost_audit/handler.js";
import { fleetDbAuditHandler } from "./src/tools/tl_fleet_db_audit/handler.js";
import { incidentTriageHandler } from "./src/tools/tl_incident_triage/handler.js";
import { jitAccessLifecycleHandler } from "./src/tools/tl_jit_access_lifecycle/handler.js";
import { jitAccessReviewHandler } from "./src/tools/tl_jit_access_review/handler.js";
import { jwtRotationScopeHandler } from "./src/tools/tl_jwt_rotation_scope/handler.js";
import { jwtSigningKeyAuditHandler } from "./src/tools/tl_jwt_signing_key_audit/handler.js";
import { networkThreatViewHandler } from "./src/tools/tl_network_threat_view/handler.js";
import { oauthChainInvestigationHandler } from "./src/tools/tl_oauth_chain_investigation/handler.js";
import { oauthProviderSetupHandler } from "./src/tools/tl_oauth_provider_setup/handler.js";
import { oidcProviderMigrationHandler } from "./src/tools/tl_oidc_provider_migration/handler.js";
import { pgsodiumEncryptionAuditHandler } from "./src/tools/tl_pgsodium_encryption_audit/handler.js";
import { pitrRestoreReadinessHandler } from "./src/tools/tl_pitr_restore_readiness/handler.js";
import { projectEndpointRoutingHandler } from "./src/tools/tl_project_endpoint_routing/handler.js";
import { projectReadinessCheckHandler } from "./src/tools/tl_project_readiness_check/handler.js";
import { replicaScaleReadinessHandler } from "./src/tools/tl_replica_scale_readiness/handler.js";
import { schemaDeployGateHandler } from "./src/tools/tl_schema_deploy_gate/handler.js";
import { secretInventoryHandler } from "./src/tools/tl_secret_inventory/handler.js";
import { serviceConfigReadHandler } from "./src/tools/tl_service_config_read/handler.js";
import { sessionCompromiseAssessmentHandler } from "./src/tools/tl_session_compromise_assessment/handler.js";
import { sslPolicyCheckHandler } from "./src/tools/tl_ssl_policy_check/handler.js";
import { ssoProviderStatusHandler } from "./src/tools/tl_sso_provider_status/handler.js";
import { storageComplianceSnapshotHandler } from "./src/tools/tl_storage_compliance_snapshot/handler.js";
import { tpaDecommissionSafetyCheckHandler } from "./src/tools/tl_tpa_decommission_safety_check/handler.js";
import { tpaSetupVerificationHandler } from "./src/tools/tl_tpa_setup_verification/handler.js";
import { userMfaProfileHandler } from "./src/tools/tl_user_mfa_profile/handler.js";
import { userProfileLookupHandler } from "./src/tools/tl_user_profile_lookup/handler.js";

// Register all tools
registerTool("tl_access_posture_snapshot", accessPostureSnapshotHandler);
registerTool("tl_advisor_brief", advisorBriefHandler);
registerTool("tl_api_key_inspector", apiKeyInspectorHandler);
registerTool("tl_async_run_tracker", asyncRunTrackerHandler);
registerTool("tl_auth_compliance_sweep", authComplianceSweepHandler);
registerTool("tl_auth_config_drift_check", authConfigDriftCheckHandler);
registerTool("tl_connection_pool_diagnostics", connectionPoolDiagnosticsHandler);
registerTool("tl_edge_deploy_readiness", edgeDeployReadinessHandler);
registerTool("tl_fleet_cost_audit", fleetCostAuditHandler);
registerTool("tl_fleet_db_audit", fleetDbAuditHandler);
registerTool("tl_incident_triage", incidentTriageHandler);
registerTool("tl_jit_access_lifecycle", jitAccessLifecycleHandler);
registerTool("tl_jit_access_review", jitAccessReviewHandler);
registerTool("tl_jwt_rotation_scope", jwtRotationScopeHandler);
registerTool("tl_jwt_signing_key_audit", jwtSigningKeyAuditHandler);
registerTool("tl_network_threat_view", networkThreatViewHandler);
registerTool("tl_oauth_chain_investigation", oauthChainInvestigationHandler);
registerTool("tl_oauth_provider_setup", oauthProviderSetupHandler);
registerTool("tl_oidc_provider_migration", oidcProviderMigrationHandler);
registerTool("tl_pgsodium_encryption_audit", pgsodiumEncryptionAuditHandler);
registerTool("tl_pitr_restore_readiness", pitrRestoreReadinessHandler);
registerTool("tl_project_endpoint_routing", projectEndpointRoutingHandler);
registerTool("tl_project_readiness_check", projectReadinessCheckHandler);
registerTool("tl_replica_scale_readiness", replicaScaleReadinessHandler);
registerTool("tl_schema_deploy_gate", schemaDeployGateHandler);
registerTool("tl_secret_inventory", secretInventoryHandler);
registerTool("tl_service_config_read", serviceConfigReadHandler);
registerTool("tl_session_compromise_assessment", sessionCompromiseAssessmentHandler);
registerTool("tl_ssl_policy_check", sslPolicyCheckHandler);
registerTool("tl_sso_provider_status", ssoProviderStatusHandler);
registerTool("tl_storage_compliance_snapshot", storageComplianceSnapshotHandler);
registerTool("tl_tpa_decommission_safety_check", tpaDecommissionSafetyCheckHandler);
registerTool("tl_tpa_setup_verification", tpaSetupVerificationHandler);
registerTool("tl_user_mfa_profile", userMfaProfileHandler);
registerTool("tl_user_profile_lookup", userProfileLookupHandler);

// stdio MCP transport: read JSON-RPC from stdin, write to stdout
const rl = readline.createInterface({ input: process.stdin });

const env: Record<string, unknown> = {
  SUPABASE_ACCESS_TOKEN: process.env["SUPABASE_ACCESS_TOKEN"] ?? process.env["SUPABASE_API_KEY"] ?? "",
  SUPABASE_PROJECT_REF: process.env["SUPABASE_PROJECT_REF"] ?? "",
  SUPABASE_SERVICE_ROLE_KEY: process.env["SUPABASE_SERVICE_ROLE_KEY"] ?? "",
};

rl.on("line", async (line) => {
  if (!line.trim()) return;

  try {
    // Create a fake Request from the JSON-RPC line
    const request = new Request("http://localhost/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: line,
    });

    const response = await handleRequest(request, env);
    const body = await response.text();

    process.stdout.write(body + "\n");
  } catch (err) {
    const error = err as Error;
    process.stdout.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32603, message: error.message },
      }) + "\n",
    );
  }
});

process.stderr.write(`Supabase MCP Server running (35 tools, stdio)\n`);
