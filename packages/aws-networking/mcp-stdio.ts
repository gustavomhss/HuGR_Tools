#!/usr/bin/env npx tsx
/**
 * AWS Networking MCP Server — stdio transport for Claude Code integration.
 *
 * Usage:
 *   AWS_ACCESS_KEY_ID=xxx AWS_SECRET_ACCESS_KEY=xxx npx tsx mcp-stdio.ts
 *
 * Register with Claude Code:
 *   claude mcp add aws-networking -- npx tsx /path/to/mcp-stdio.ts
 *
 * Env vars:
 *   AWS_ACCESS_KEY_ID       — Required. Your AWS access key ID.
 *   AWS_SECRET_ACCESS_KEY   — Required. Your AWS secret access key.
 *   AWS_REGION              — Optional. Defaults to us-east-1.
 *   AWS_SESSION_TOKEN       — Optional. For temporary STS credentials.
 */

import * as readline from "node:readline";
import { registerTool, handleRequest } from "./src/server.js";

// Import all 16 tool handlers
// NOTE: Tool handlers are not yet implemented. Uncomment as they are built.
// import { apiGatewayInventoryHandler } from "./src/tools/tl_api_gateway_inventory/handler.js";
// import { apiGatewayStageDriftHandler } from "./src/tools/tl_api_gateway_stage_drift/handler.js";
// import { apiGatewayUsageAnalysisHandler } from "./src/tools/tl_api_gateway_usage_analysis/handler.js";
// import { cdnDistributionReviewHandler } from "./src/tools/tl_cdn_distribution_review/handler.js";
// import { cdnInvalidationTrackerHandler } from "./src/tools/tl_cdn_invalidation_tracker/handler.js";
// import { cdnOriginShieldReviewHandler } from "./src/tools/tl_cdn_origin_shield_review/handler.js";
// import { crossServiceEndpointMapHandler } from "./src/tools/tl_cross_service_endpoint_map/handler.js";
// import { dnsFailoverReadinessHandler } from "./src/tools/tl_dns_failover_readiness/handler.js";
// import { dnsHealthCheckStatusHandler } from "./src/tools/tl_dns_health_check_status/handler.js";
// import { dnsZoneAuditHandler } from "./src/tools/tl_dns_zone_audit/handler.js";
// import { elbListenerRuleAuditHandler } from "./src/tools/tl_elb_listener_rule_audit/handler.js";
// import { elbSecurityPolicyAuditHandler } from "./src/tools/tl_elb_security_policy_audit/handler.js";
// import { loadBalancerHealthHandler } from "./src/tools/tl_load_balancer_health/handler.js";
// import { route53RecordDriftHandler } from "./src/tools/tl_route53_record_drift/handler.js";
// import { sslCertificateExpiryHandler } from "./src/tools/tl_ssl_certificate_expiry/handler.js";
// import { targetGroupDrainHandler } from "./src/tools/tl_target_group_drain/handler.js";

// Register all 16 tools (uncomment as handlers are implemented)
// registerTool("tl_api_gateway_inventory", apiGatewayInventoryHandler);
// registerTool("tl_api_gateway_stage_drift", apiGatewayStageDriftHandler);
// registerTool("tl_api_gateway_usage_analysis", apiGatewayUsageAnalysisHandler);
// registerTool("tl_cdn_distribution_review", cdnDistributionReviewHandler);
// registerTool("tl_cdn_invalidation_tracker", cdnInvalidationTrackerHandler);
// registerTool("tl_cdn_origin_shield_review", cdnOriginShieldReviewHandler);
// registerTool("tl_cross_service_endpoint_map", crossServiceEndpointMapHandler);
// registerTool("tl_dns_failover_readiness", dnsFailoverReadinessHandler);
// registerTool("tl_dns_health_check_status", dnsHealthCheckStatusHandler);
// registerTool("tl_dns_zone_audit", dnsZoneAuditHandler);
// registerTool("tl_elb_listener_rule_audit", elbListenerRuleAuditHandler);
// registerTool("tl_elb_security_policy_audit", elbSecurityPolicyAuditHandler);
// registerTool("tl_load_balancer_health", loadBalancerHealthHandler);
// registerTool("tl_route53_record_drift", route53RecordDriftHandler);
// registerTool("tl_ssl_certificate_expiry", sslCertificateExpiryHandler);
// registerTool("tl_target_group_drain", targetGroupDrainHandler);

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

process.stderr.write(`AWS Networking MCP Server running (16 tools, stdio)\n`);
