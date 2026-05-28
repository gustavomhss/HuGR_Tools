#!/usr/bin/env npx tsx
/**
 * AWS AI (Bedrock) MCP Server — stdio transport for Claude Code integration.
 *
 * Usage:
 *   AWS_ACCESS_KEY_ID=xxx AWS_SECRET_ACCESS_KEY=xxx npx tsx mcp-stdio.ts
 *
 * Register with Claude Code:
 *   claude mcp add aws-ai -- npx tsx /path/to/mcp-stdio.ts
 */

import * as readline from "node:readline";
import { registerTool, handleRequest } from "./src/server.js";

import { modelCatalogHandler } from "./src/tools/tl_model_catalog/handler.js";
import { customModelInventoryHandler } from "./src/tools/tl_custom_model_inventory/handler.js";
import { modelInvocationLoggingHandler } from "./src/tools/tl_model_invocation_logging/handler.js";
import { guardrailAuditHandler } from "./src/tools/tl_guardrail_audit/handler.js";
import { provisionedThroughputStatusHandler } from "./src/tools/tl_provisioned_throughput_status/handler.js";
import { modelEvaluationResultsHandler } from "./src/tools/tl_model_evaluation_results/handler.js";
import { knowledgeBaseInventoryHandler } from "./src/tools/tl_knowledge_base_inventory/handler.js";

registerTool("tl_model_catalog", modelCatalogHandler);
registerTool("tl_custom_model_inventory", customModelInventoryHandler);
registerTool("tl_model_invocation_logging", modelInvocationLoggingHandler);
registerTool("tl_guardrail_audit", guardrailAuditHandler);
registerTool("tl_provisioned_throughput_status", provisionedThroughputStatusHandler);
registerTool("tl_model_evaluation_results", modelEvaluationResultsHandler);
registerTool("tl_knowledge_base_inventory", knowledgeBaseInventoryHandler);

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
      JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32603, message: error.message } }) + "\n",
    );
  }
});

process.stderr.write(`AWS AI (Bedrock) MCP Server running (7 tools, stdio)\n`);
