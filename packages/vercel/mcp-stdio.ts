#!/usr/bin/env npx tsx
/**
 * Vercel MCP Server — stdio transport for Claude Code integration.
 *
 * Usage:
 *   VERCEL_TOKEN=xxx npx tsx mcp-stdio.ts
 *
 * Register with Claude Code:
 *   claude mcp add vercel -- npx tsx /path/to/mcp-stdio.ts
 */

import * as readline from "node:readline";
import { registerTool, handleRequest } from "./src/server.js";

// Import all 40 tool handlers
import { accessGroupRestructureAuditHandler } from "./src/tools/tl_access_group_restructure_audit/handler.js";
import { accessPermissionsAuditHandler } from "./src/tools/tl_access_permissions_audit/handler.js";
import { artifactStorageAuditHandler } from "./src/tools/tl_artifact_storage_audit/handler.js";
import { billingAnalysisHandler } from "./src/tools/tl_billing_analysis/handler.js";
import { billingPeriodReadinessHandler } from "./src/tools/tl_billing_period_readiness/handler.js";
import { brokenEnvRecoveryCheckHandler } from "./src/tools/tl_broken_env_recovery_check/handler.js";
import { buildCacheHealthHandler } from "./src/tools/tl_build_cache_health/handler.js";
import { canaryHealthSnapshotHandler } from "./src/tools/tl_canary_health_snapshot/handler.js";
import { canaryRollbackContextHandler } from "./src/tools/tl_canary_rollback_context/handler.js";
import { checkConfigAuditHandler } from "./src/tools/tl_check_config_audit/handler.js";
import { checkGatedPromotionHandler } from "./src/tools/tl_check_gated_promotion/handler.js";
import { connectNetworkAuditHandler } from "./src/tools/tl_connect_network_audit/handler.js";
import { connectNetworkProvisioningCheckHandler } from "./src/tools/tl_connect_network_provisioning_check/handler.js";
import { deploymentActionDebuggerHandler } from "./src/tools/tl_deployment_action_debugger/handler.js";
import { deploymentFailureTriageHandler } from "./src/tools/tl_deployment_failure_triage/handler.js";
import { domainRegistrarOpsHandler } from "./src/tools/tl_domain_registrar_ops/handler.js";
import { drainPipelineAuditHandler } from "./src/tools/tl_drain_pipeline_audit/handler.js";
import { edgeConfigInvestigationHandler } from "./src/tools/tl_edge_config_investigation/handler.js";
import { featureFlagDeploymentStateHandler } from "./src/tools/tl_feature_flag_deployment_state/handler.js";
import { firewallBypassAuditHandler } from "./src/tools/tl_firewall_bypass_audit/handler.js";
import { firewallIncidentStateHandler } from "./src/tools/tl_firewall_incident_state/handler.js";
import { flagStaleAuditHandler } from "./src/tools/tl_flag_stale_audit/handler.js";
import { installationProvisionCheckHandler } from "./src/tools/tl_installation_provision_check/handler.js";
import { integrationAccessInventoryHandler } from "./src/tools/tl_integration_access_inventory/handler.js";
import { logDrainConfigPreflightHandler } from "./src/tools/tl_log_drain_config_preflight/handler.js";
import { logDrainHealthCheckHandler } from "./src/tools/tl_log_drain_health_check/handler.js";
import { memberAccessLifecycleHandler } from "./src/tools/tl_member_access_lifecycle/handler.js";
import { previewAliasStatusHandler } from "./src/tools/tl_preview_alias_status/handler.js";
import { projectBootstrapVerifyHandler } from "./src/tools/tl_project_bootstrap_verify/handler.js";
import { redirectCollectionAuditHandler } from "./src/tools/tl_redirect_collection_audit/handler.js";
import { redirectDeploymentVerifyHandler } from "./src/tools/tl_redirect_deployment_verify/handler.js";
import { routeConfigInspectorHandler } from "./src/tools/tl_route_config_inspector/handler.js";
import { routeExposureAuditHandler } from "./src/tools/tl_route_exposure_audit/handler.js";
import { sandboxGovernanceReporterHandler } from "./src/tools/tl_sandbox_governance_reporter/handler.js";
import { sandboxIncidentInspectorHandler } from "./src/tools/tl_sandbox_incident_inspector/handler.js";
import { snapshotRestoreValidatorHandler } from "./src/tools/tl_snapshot_restore_validator/handler.js";
import { sslCertHealthHandler } from "./src/tools/tl_ssl_cert_health/handler.js";
import { ssoLockoutDiagnosisHandler } from "./src/tools/tl_sso_lockout_diagnosis/handler.js";
import { vendorOffboardPrecheckHandler } from "./src/tools/tl_vendor_offboard_precheck/handler.js";
import { webhookRegistrationCheckHandler } from "./src/tools/tl_webhook_registration_check/handler.js";

// Register all tools
registerTool("tl_access_group_restructure_audit", accessGroupRestructureAuditHandler);
registerTool("tl_access_permissions_audit", accessPermissionsAuditHandler);
registerTool("tl_artifact_storage_audit", artifactStorageAuditHandler);
registerTool("tl_billing_analysis", billingAnalysisHandler);
registerTool("tl_billing_period_readiness", billingPeriodReadinessHandler);
registerTool("tl_broken_env_recovery_check", brokenEnvRecoveryCheckHandler);
registerTool("tl_build_cache_health", buildCacheHealthHandler);
registerTool("tl_canary_health_snapshot", canaryHealthSnapshotHandler);
registerTool("tl_canary_rollback_context", canaryRollbackContextHandler);
registerTool("tl_check_config_audit", checkConfigAuditHandler);
registerTool("tl_check_gated_promotion", checkGatedPromotionHandler);
registerTool("tl_connect_network_audit", connectNetworkAuditHandler);
registerTool("tl_connect_network_provisioning_check", connectNetworkProvisioningCheckHandler);
registerTool("tl_deployment_action_debugger", deploymentActionDebuggerHandler);
registerTool("tl_deployment_failure_triage", deploymentFailureTriageHandler);
registerTool("tl_domain_registrar_ops", domainRegistrarOpsHandler);
registerTool("tl_drain_pipeline_audit", drainPipelineAuditHandler);
registerTool("tl_edge_config_investigation", edgeConfigInvestigationHandler);
registerTool("tl_feature_flag_deployment_state", featureFlagDeploymentStateHandler);
registerTool("tl_firewall_bypass_audit", firewallBypassAuditHandler);
registerTool("tl_firewall_incident_state", firewallIncidentStateHandler);
registerTool("tl_flag_stale_audit", flagStaleAuditHandler);
registerTool("tl_installation_provision_check", installationProvisionCheckHandler);
registerTool("tl_integration_access_inventory", integrationAccessInventoryHandler);
registerTool("tl_log_drain_config_preflight", logDrainConfigPreflightHandler);
registerTool("tl_log_drain_health_check", logDrainHealthCheckHandler);
registerTool("tl_member_access_lifecycle", memberAccessLifecycleHandler);
registerTool("tl_preview_alias_status", previewAliasStatusHandler);
registerTool("tl_project_bootstrap_verify", projectBootstrapVerifyHandler);
registerTool("tl_redirect_collection_audit", redirectCollectionAuditHandler);
registerTool("tl_redirect_deployment_verify", redirectDeploymentVerifyHandler);
registerTool("tl_route_config_inspector", routeConfigInspectorHandler);
registerTool("tl_route_exposure_audit", routeExposureAuditHandler);
registerTool("tl_sandbox_governance_reporter", sandboxGovernanceReporterHandler);
registerTool("tl_sandbox_incident_inspector", sandboxIncidentInspectorHandler);
registerTool("tl_snapshot_restore_validator", snapshotRestoreValidatorHandler);
registerTool("tl_ssl_cert_health", sslCertHealthHandler);
registerTool("tl_sso_lockout_diagnosis", ssoLockoutDiagnosisHandler);
registerTool("tl_vendor_offboard_precheck", vendorOffboardPrecheckHandler);
registerTool("tl_webhook_registration_check", webhookRegistrationCheckHandler);

// stdio MCP transport: read JSON-RPC from stdin, write to stdout
const rl = readline.createInterface({ input: process.stdin });

const env: Record<string, unknown> = {
  VERCEL_TOKEN: process.env["VERCEL_TOKEN"] ?? "",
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

process.stderr.write(`Vercel MCP Server running (40 tools, stdio)\n`);
