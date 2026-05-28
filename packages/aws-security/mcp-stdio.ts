#!/usr/bin/env npx tsx
/**
 * AWS Security MCP Server — stdio transport for Claude Code integration.
 *
 * Usage:
 *   AWS_ACCESS_KEY_ID=xxx AWS_SECRET_ACCESS_KEY=xxx npx tsx mcp-stdio.ts
 *
 * Register with Claude Code:
 *   claude mcp add aws-security -- npx tsx /path/to/mcp-stdio.ts
 *
 * Env vars:
 *   AWS_ACCESS_KEY_ID       — Required. Your AWS access key ID.
 *   AWS_SECRET_ACCESS_KEY   — Required. Your AWS secret access key.
 *   AWS_REGION              — Optional. Defaults to us-east-1.
 *   AWS_SESSION_TOKEN       — Optional. For temporary STS credentials.
 */

import * as readline from "node:readline";
import { registerTool, handleRequest } from "./src/server.js";

// Import all 19 tool handlers
// NOTE: Tool handlers are not yet implemented. Uncomment as they are built.
// import { encryptionKeyAuditHandler } from "./src/tools/tl_encryption_key_audit/handler.js";
// import { guarddutyDetectorStatusHandler } from "./src/tools/tl_guardduty_detector_status/handler.js";
// import { guarddutyFindingDetailsHandler } from "./src/tools/tl_guardduty_finding_details/handler.js";
// import { inspectorCoverageReportHandler } from "./src/tools/tl_inspector_coverage_report/handler.js";
// import { inspectorFindingDetailsHandler } from "./src/tools/tl_inspector_finding_details/handler.js";
// import { kmsKeyInventoryHandler } from "./src/tools/tl_kms_key_inventory/handler.js";
// import { kmsKeyPolicyAnalyzerHandler } from "./src/tools/tl_kms_key_policy_analyzer/handler.js";
// import { secretsInventoryHandler } from "./src/tools/tl_secrets_inventory/handler.js";
// import { secretsPolicyAnalyzerHandler } from "./src/tools/tl_secrets_policy_analyzer/handler.js";
// import { secretsRotationComplianceHandler } from "./src/tools/tl_secrets_rotation_compliance/handler.js";
// import { securityFindingsUnifiedHandler } from "./src/tools/tl_security_findings_unified/handler.js";
// import { securityPostureScoreHandler } from "./src/tools/tl_security_posture_score/handler.js";
// import { securityhubInsightExplorerHandler } from "./src/tools/tl_securityhub_insight_explorer/handler.js";
// import { securityhubStandardsComplianceHandler } from "./src/tools/tl_securityhub_standards_compliance/handler.js";
// import { threatDetectionDashboardHandler } from "./src/tools/tl_threat_detection_dashboard/handler.js";
// import { vulnerabilityTriageHandler } from "./src/tools/tl_vulnerability_triage/handler.js";
// import { wafAclInventoryHandler } from "./src/tools/tl_waf_acl_inventory/handler.js";
// import { wafIpSetInspectorHandler } from "./src/tools/tl_waf_ip_set_inspector/handler.js";
// import { wafRuleEffectivenessHandler } from "./src/tools/tl_waf_rule_effectiveness/handler.js";

// Register all 19 tools (uncomment as handlers are implemented)
// registerTool("tl_encryption_key_audit", encryptionKeyAuditHandler);
// registerTool("tl_guardduty_detector_status", guarddutyDetectorStatusHandler);
// registerTool("tl_guardduty_finding_details", guarddutyFindingDetailsHandler);
// registerTool("tl_inspector_coverage_report", inspectorCoverageReportHandler);
// registerTool("tl_inspector_finding_details", inspectorFindingDetailsHandler);
// registerTool("tl_kms_key_inventory", kmsKeyInventoryHandler);
// registerTool("tl_kms_key_policy_analyzer", kmsKeyPolicyAnalyzerHandler);
// registerTool("tl_secrets_inventory", secretsInventoryHandler);
// registerTool("tl_secrets_policy_analyzer", secretsPolicyAnalyzerHandler);
// registerTool("tl_secrets_rotation_compliance", secretsRotationComplianceHandler);
// registerTool("tl_security_findings_unified", securityFindingsUnifiedHandler);
// registerTool("tl_security_posture_score", securityPostureScoreHandler);
// registerTool("tl_securityhub_insight_explorer", securityhubInsightExplorerHandler);
// registerTool("tl_securityhub_standards_compliance", securityhubStandardsComplianceHandler);
// registerTool("tl_threat_detection_dashboard", threatDetectionDashboardHandler);
// registerTool("tl_vulnerability_triage", vulnerabilityTriageHandler);
// registerTool("tl_waf_acl_inventory", wafAclInventoryHandler);
// registerTool("tl_waf_ip_set_inspector", wafIpSetInspectorHandler);
// registerTool("tl_waf_rule_effectiveness", wafRuleEffectivenessHandler);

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

process.stderr.write(`AWS Security MCP Server running (19 tools, stdio)\n`);
