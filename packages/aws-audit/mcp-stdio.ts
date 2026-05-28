#!/usr/bin/env npx tsx
/**
 * AWS Audit MCP Server — stdio transport for Claude Code integration.
 *
 * Usage:
 *   AWS_ACCESS_KEY_ID=xxx AWS_SECRET_ACCESS_KEY=xxx npx tsx mcp-stdio.ts
 *
 * Register with Claude Code:
 *   claude mcp add aws-audit -- npx tsx /path/to/mcp-stdio.ts
 *
 * Env vars:
 *   AWS_ACCESS_KEY_ID       — Required. Your AWS access key ID.
 *   AWS_SECRET_ACCESS_KEY   — Required. Your AWS secret access key.
 *   AWS_REGION              — Optional. Defaults to us-east-1.
 *   AWS_SESSION_TOKEN       — Optional. For temporary STS credentials.
 */

import * as readline from "node:readline";
import { registerTool, handleRequest } from "./src/server.js";

// Import all 13 tool handlers
// NOTE: Tool handlers are not yet implemented. Uncomment as they are built.
// import { auditTrailHealthHandler } from "./src/tools/tl_audit_trail_health/handler.js";
// import { complianceDashboardHandler } from "./src/tools/tl_compliance_dashboard/handler.js";
// import { configDriftDetectorHandler } from "./src/tools/tl_config_drift_detector/handler.js";
// import { configRecorderStatusHandler } from "./src/tools/tl_config_recorder_status/handler.js";
// import { configRuleDetailHandler } from "./src/tools/tl_config_rule_detail/handler.js";
// import { configRuleRemediationHandler } from "./src/tools/tl_config_rule_remediation/handler.js";
// import { discoveredResourcesHandler } from "./src/tools/tl_discovered_resources/handler.js";
// import { nonCompliantResourcesHandler } from "./src/tools/tl_non_compliant_resources/handler.js";
// import { remediationStatusHandler } from "./src/tools/tl_remediation_status/handler.js";
// import { resourceComplianceLookupHandler } from "./src/tools/tl_resource_compliance_lookup/handler.js";
// import { securityEventInvestigationHandler } from "./src/tools/tl_security_event_investigation/handler.js";
// import { trailEventSelectorsHandler } from "./src/tools/tl_trail_event_selectors/handler.js";
// import { trailListOverviewHandler } from "./src/tools/tl_trail_list_overview/handler.js";

// Register all 13 tools (uncomment as handlers are implemented)
// registerTool("tl_audit_trail_health", auditTrailHealthHandler);
// registerTool("tl_compliance_dashboard", complianceDashboardHandler);
// registerTool("tl_config_drift_detector", configDriftDetectorHandler);
// registerTool("tl_config_recorder_status", configRecorderStatusHandler);
// registerTool("tl_config_rule_detail", configRuleDetailHandler);
// registerTool("tl_config_rule_remediation", configRuleRemediationHandler);
// registerTool("tl_discovered_resources", discoveredResourcesHandler);
// registerTool("tl_non_compliant_resources", nonCompliantResourcesHandler);
// registerTool("tl_remediation_status", remediationStatusHandler);
// registerTool("tl_resource_compliance_lookup", resourceComplianceLookupHandler);
// registerTool("tl_security_event_investigation", securityEventInvestigationHandler);
// registerTool("tl_trail_event_selectors", trailEventSelectorsHandler);
// registerTool("tl_trail_list_overview", trailListOverviewHandler);

// stdio MCP transport: read JSON-RPC from stdin, write to stdout
const rl = readline.createInterface({ input: process.stdin });

const env: Record<string, unknown> = {
  AWS_ACCESS_KEY_ID: process.env["AWS_ACCESS_KEY_ID"] ?? "",
  AWS_SECRET_ACCESS_KEY: process.env["AWS_SECRET_ACCESS_KEY"] ?? "",
  AWS_REGION: process.env["AWS_REGION"] ?? "us-east-1",
  AWS_SESSION_TOKEN: process.env["AWS_SESSION_TOKEN"] ?? "",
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

process.stderr.write(`AWS Audit MCP Server running (13 tools, stdio)\n`);
