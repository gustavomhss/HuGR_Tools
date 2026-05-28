#!/usr/bin/env npx tsx
/**
 * Sentry MCP Server — stdio transport for Claude Code integration.
 *
 * Usage:
 *   SENTRY_AUTH_TOKEN=xxx npx tsx mcp-stdio.ts
 *
 * Register with Claude Code:
 *   claude mcp add sentry -- npx tsx /path/to/mcp-stdio.ts
 */

import * as readline from "node:readline";
import { registerTool, handleRequest } from "./src/server.js";

// Import all 27 tool handlers
import { alertNoiseAuditHandler } from "./src/tools/tl_alert_noise_audit/handler.js";
import { autofixStatusCheckHandler } from "./src/tools/tl_autofix_status_check/handler.js";
import { cronCheckinDiagnosisHandler } from "./src/tools/tl_cron_checkin_diagnosis/handler.js";
import { dashboardTemplateAuditHandler } from "./src/tools/tl_dashboard_template_audit/handler.js";
import { deployRegressionReportHandler } from "./src/tools/tl_deploy_regression_report/handler.js";
import { detectorHealthCheckHandler } from "./src/tools/tl_detector_health_check/handler.js";
import { discoverQueryValidatorHandler } from "./src/tools/tl_discover_query_validator/handler.js";
import { errorBacklogOverviewHandler } from "./src/tools/tl_error_backlog_overview/handler.js";
import { externalLinkGovernanceHandler } from "./src/tools/tl_external_link_governance/handler.js";
import { identityAttributionAuditHandler } from "./src/tools/tl_identity_attribution_audit/handler.js";
import { incidentTriageHandler } from "./src/tools/tl_incident_triage/handler.js";
import { integrationHealthInspectorHandler } from "./src/tools/tl_integration_health_inspector/handler.js";
import { issueTriageAndForensicsHandler } from "./src/tools/tl_issue_triage_and_forensics/handler.js";
import { latencySpikeInvestigationHandler } from "./src/tools/tl_latency_spike_investigation/handler.js";
import { memberAccessProfileHandler } from "./src/tools/tl_member_access_profile/handler.js";
import { memberTeamReadinessHandler } from "./src/tools/tl_member_team_readiness/handler.js";
import { monitorEnvCoverageHandler } from "./src/tools/tl_monitor_env_coverage/handler.js";
import { postmortemBuilderHandler } from "./src/tools/tl_postmortem_builder/handler.js";
import { preDeployBaselineSnapshotHandler } from "./src/tools/tl_pre_deploy_baseline_snapshot/handler.js";
import { preventSecurityContextHandler } from "./src/tools/tl_prevent_security_context/handler.js";
import { preventWeeklyAuditHandler } from "./src/tools/tl_prevent_weekly_audit/handler.js";
import { projectDsnAuditHandler } from "./src/tools/tl_project_dsn_audit/handler.js";
import { releaseRegressionAnalysisHandler } from "./src/tools/tl_release_regression_analysis/handler.js";
import { replayEvidenceHarvestHandler } from "./src/tools/tl_replay_evidence_harvest/handler.js";
import { scimProvisioningHealthHandler } from "./src/tools/tl_scim_provisioning_health/handler.js";
import { teamEnvironmentHygieneHandler } from "./src/tools/tl_team_environment_hygiene/handler.js";
import { teamMigrationVerifierHandler } from "./src/tools/tl_team_migration_verifier/handler.js";

// Register all tools
registerTool("tl_alert_noise_audit", alertNoiseAuditHandler);
registerTool("tl_autofix_status_check", autofixStatusCheckHandler);
registerTool("tl_cron_checkin_diagnosis", cronCheckinDiagnosisHandler);
registerTool("tl_dashboard_template_audit", dashboardTemplateAuditHandler);
registerTool("tl_deploy_regression_report", deployRegressionReportHandler);
registerTool("tl_detector_health_check", detectorHealthCheckHandler);
registerTool("tl_discover_query_validator", discoverQueryValidatorHandler);
registerTool("tl_error_backlog_overview", errorBacklogOverviewHandler);
registerTool("tl_external_link_governance", externalLinkGovernanceHandler);
registerTool("tl_identity_attribution_audit", identityAttributionAuditHandler);
registerTool("tl_incident_triage", incidentTriageHandler);
registerTool("tl_integration_health_inspector", integrationHealthInspectorHandler);
registerTool("tl_issue_triage_and_forensics", issueTriageAndForensicsHandler);
registerTool("tl_latency_spike_investigation", latencySpikeInvestigationHandler);
registerTool("tl_member_access_profile", memberAccessProfileHandler);
registerTool("tl_member_team_readiness", memberTeamReadinessHandler);
registerTool("tl_monitor_env_coverage", monitorEnvCoverageHandler);
registerTool("tl_postmortem_builder", postmortemBuilderHandler);
registerTool("tl_pre_deploy_baseline_snapshot", preDeployBaselineSnapshotHandler);
registerTool("tl_prevent_security_context", preventSecurityContextHandler);
registerTool("tl_prevent_weekly_audit", preventWeeklyAuditHandler);
registerTool("tl_project_dsn_audit", projectDsnAuditHandler);
registerTool("tl_release_regression_analysis", releaseRegressionAnalysisHandler);
registerTool("tl_replay_evidence_harvest", replayEvidenceHarvestHandler);
registerTool("tl_scim_provisioning_health", scimProvisioningHealthHandler);
registerTool("tl_team_environment_hygiene", teamEnvironmentHygieneHandler);
registerTool("tl_team_migration_verifier", teamMigrationVerifierHandler);

// stdio MCP transport: read JSON-RPC from stdin, write to stdout
const rl = readline.createInterface({ input: process.stdin });

const env: Record<string, unknown> = {
  SENTRY_AUTH_TOKEN: process.env["SENTRY_AUTH_TOKEN"] ?? "",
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

process.stderr.write(`Sentry MCP Server running (27 tools, stdio)\n`);
