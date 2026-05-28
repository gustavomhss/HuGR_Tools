#!/usr/bin/env npx tsx
import * as readline from "node:readline";
import { registerTool, handleRequest } from "./src/server.js";

import { accessKeyRotationCheckHandler } from "./src/tools/tl_access_key_rotation_check/handler.js";
import { iamAccountSummaryHandler } from "./src/tools/tl_iam_account_summary/handler.js";
import { iamGroupListHandler } from "./src/tools/tl_iam_group_list/handler.js";
import { iamPolicyListHandler } from "./src/tools/tl_iam_policy_list/handler.js";
import { iamRoleDetailHandler } from "./src/tools/tl_iam_role_detail/handler.js";
import { iamRoleListHandler } from "./src/tools/tl_iam_role_list/handler.js";
import { iamUserDetailHandler } from "./src/tools/tl_iam_user_detail/handler.js";
import { iamUserListHandler } from "./src/tools/tl_iam_user_list/handler.js";
import { iamUserRiskAuditHandler } from "./src/tools/tl_iam_user_risk_audit/handler.js";
import { policyOverprivilegeScanHandler } from "./src/tools/tl_policy_overprivilege_scan/handler.js";
import { rolePermissionBlastRadiusHandler } from "./src/tools/tl_role_permission_blast_radius/handler.js";

registerTool("tl_access_key_rotation_check", accessKeyRotationCheckHandler);
registerTool("tl_iam_account_summary", iamAccountSummaryHandler);
registerTool("tl_iam_group_list", iamGroupListHandler);
registerTool("tl_iam_policy_list", iamPolicyListHandler);
registerTool("tl_iam_role_detail", iamRoleDetailHandler);
registerTool("tl_iam_role_list", iamRoleListHandler);
registerTool("tl_iam_user_detail", iamUserDetailHandler);
registerTool("tl_iam_user_list", iamUserListHandler);
registerTool("tl_iam_user_risk_audit", iamUserRiskAuditHandler);
registerTool("tl_policy_overprivilege_scan", policyOverprivilegeScanHandler);
registerTool("tl_role_permission_blast_radius", rolePermissionBlastRadiusHandler);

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
process.stderr.write("aws-iam MCP Server running (stdio)\n");
