#!/usr/bin/env npx tsx
import * as readline from "node:readline";
import { registerTool, handleRequest } from "./src/server.js";

import { bucketAclHandler } from "./src/tools/tl_bucket_acl/handler.js";
import { bucketCorsHandler } from "./src/tools/tl_bucket_cors/handler.js";
import { bucketEncryptionHandler } from "./src/tools/tl_bucket_encryption/handler.js";
import { bucketLifecycleHandler } from "./src/tools/tl_bucket_lifecycle/handler.js";
import { bucketLocationHandler } from "./src/tools/tl_bucket_location/handler.js";
import { bucketLoggingHandler } from "./src/tools/tl_bucket_logging/handler.js";
import { bucketNotificationHandler } from "./src/tools/tl_bucket_notification/handler.js";
import { bucketPolicyHandler } from "./src/tools/tl_bucket_policy/handler.js";
import { bucketReplicationHandler } from "./src/tools/tl_bucket_replication/handler.js";
import { bucketSecurityAuditHandler } from "./src/tools/tl_bucket_security_audit/handler.js";
import { bucketTaggingHandler } from "./src/tools/tl_bucket_tagging/handler.js";
import { bucketVersioningHandler } from "./src/tools/tl_bucket_versioning/handler.js";
import { bucketWebsiteHandler } from "./src/tools/tl_bucket_website/handler.js";
import { listBucketsHandler } from "./src/tools/tl_list_buckets/handler.js";
import { listObjectsHandler } from "./src/tools/tl_list_objects/handler.js";
import { publicAccessBlockHandler } from "./src/tools/tl_public_access_block/handler.js";

registerTool("tl_bucket_acl", bucketAclHandler);
registerTool("tl_bucket_cors", bucketCorsHandler);
registerTool("tl_bucket_encryption", bucketEncryptionHandler);
registerTool("tl_bucket_lifecycle", bucketLifecycleHandler);
registerTool("tl_bucket_location", bucketLocationHandler);
registerTool("tl_bucket_logging", bucketLoggingHandler);
registerTool("tl_bucket_notification", bucketNotificationHandler);
registerTool("tl_bucket_policy", bucketPolicyHandler);
registerTool("tl_bucket_replication", bucketReplicationHandler);
registerTool("tl_bucket_security_audit", bucketSecurityAuditHandler);
registerTool("tl_bucket_tagging", bucketTaggingHandler);
registerTool("tl_bucket_versioning", bucketVersioningHandler);
registerTool("tl_bucket_website", bucketWebsiteHandler);
registerTool("tl_list_buckets", listBucketsHandler);
registerTool("tl_list_objects", listObjectsHandler);
registerTool("tl_public_access_block", publicAccessBlockHandler);

const rl = readline.createInterface({ input: process.stdin });
const env: Record<string, unknown> = {
  AWS_REGION: process.env["AWS_REGION"] ?? "us-east-1",
  AWS_ACCESS_KEY_ID: process.env["AWS_ACCESS_KEY_ID"] ?? "",
  AWS_SECRET_ACCESS_KEY: process.env["AWS_SECRET_ACCESS_KEY"] ?? "",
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
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32603, message: (err as Error).message } }) + "\n");
  }
});
process.stderr.write("aws-s3 MCP Server running (stdio)\n");
