#!/usr/bin/env npx tsx
/**
 * AWS ML (SageMaker) MCP Server — stdio transport for Claude Code integration.
 *
 * Usage:
 *   AWS_ACCESS_KEY_ID=xxx AWS_SECRET_ACCESS_KEY=xxx npx tsx mcp-stdio.ts
 *
 * Register with Claude Code:
 *   claude mcp add aws-ml -- npx tsx /path/to/mcp-stdio.ts
 *
 * Env vars:
 *   AWS_ACCESS_KEY_ID       — Required. Your AWS access key ID.
 *   AWS_SECRET_ACCESS_KEY   — Required. Your AWS secret access key.
 *   AWS_REGION              — Optional. Defaults to us-east-1.
 *   AWS_SESSION_TOKEN       — Optional. For temporary STS credentials.
 */

import * as readline from "node:readline";
import { registerTool, handleRequest } from "./src/server.js";

// Import all 6 tool handlers
import { sagemakerEndpointHealthHandler } from "./src/tools/tl_sagemaker_endpoint_health/handler.js";
import { sagemakerTrainingJobsHandler } from "./src/tools/tl_sagemaker_training_jobs/handler.js";
import { sagemakerModelInventoryHandler } from "./src/tools/tl_sagemaker_model_inventory/handler.js";
import { sagemakerNotebookAuditHandler } from "./src/tools/tl_sagemaker_notebook_audit/handler.js";
import { sagemakerPipelineStatusHandler } from "./src/tools/tl_sagemaker_pipeline_status/handler.js";
import { sagemakerFeatureStoreHandler } from "./src/tools/tl_sagemaker_feature_store/handler.js";

// Register all 6 tools
registerTool("tl_sagemaker_endpoint_health", sagemakerEndpointHealthHandler);
registerTool("tl_sagemaker_training_jobs", sagemakerTrainingJobsHandler);
registerTool("tl_sagemaker_model_inventory", sagemakerModelInventoryHandler);
registerTool("tl_sagemaker_notebook_audit", sagemakerNotebookAuditHandler);
registerTool("tl_sagemaker_pipeline_status", sagemakerPipelineStatusHandler);
registerTool("tl_sagemaker_feature_store", sagemakerFeatureStoreHandler);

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

process.stderr.write(`AWS ML (SageMaker) MCP Server running (6 tools, stdio)\n`);
