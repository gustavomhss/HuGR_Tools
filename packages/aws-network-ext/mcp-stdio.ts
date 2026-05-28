#!/usr/bin/env npx tsx
/**
 * AWS Network Ext MCP Server — stdio transport for Claude Code integration.
 *
 * Usage:
 *   AWS_ACCESS_KEY_ID=xxx AWS_SECRET_ACCESS_KEY=xxx npx tsx mcp-stdio.ts
 *
 * Register with Claude Code:
 *   claude mcp add aws-network-ext -- npx tsx /path/to/mcp-stdio.ts
 *
 * Env vars:
 *   AWS_ACCESS_KEY_ID       — Required. Your AWS access key ID.
 *   AWS_SECRET_ACCESS_KEY   — Required. Your AWS secret access key.
 *   AWS_REGION              — Optional. Defaults to us-east-1.
 *   AWS_SESSION_TOKEN       — Optional. For temporary STS credentials.
 */

import * as readline from "node:readline";
import { registerTool, handleRequest } from "./src/server.js";

// Import all 5 tool handlers
import { transitGatewayTopologyHandler } from "./src/tools/tl_transit_gateway_topology/handler.js";
import { vpnConnectionHealthHandler } from "./src/tools/tl_vpn_connection_health/handler.js";
import { directConnectStatusHandler } from "./src/tools/tl_direct_connect_status/handler.js";
import { globalAcceleratorHealthHandler } from "./src/tools/tl_global_accelerator_health/handler.js";
import { vpcEndpointAuditHandler } from "./src/tools/tl_vpc_endpoint_audit/handler.js";

// Register all 5 tools
registerTool("tl_transit_gateway_topology", transitGatewayTopologyHandler);
registerTool("tl_vpn_connection_health", vpnConnectionHealthHandler);
registerTool("tl_direct_connect_status", directConnectStatusHandler);
registerTool("tl_global_accelerator_health", globalAcceleratorHealthHandler);
registerTool("tl_vpc_endpoint_audit", vpcEndpointAuditHandler);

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

process.stderr.write(`AWS Network Ext MCP Server running (5 tools, stdio)\n`);
