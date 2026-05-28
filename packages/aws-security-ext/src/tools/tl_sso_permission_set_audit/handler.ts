import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsSecurityExtProvider } from "../../adapter/client.js";
import type { SSOPermissionSetAuditParams } from "./schema.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { ListInstancesCommand, ListPermissionSetsCommand, DescribePermissionSetCommand } from "@aws-sdk/client-sso-admin";

export const ssoPermissionSetAuditHandler = async (rawParams: SSOPermissionSetAuditParams, ctx: ToolContext<AwsSecurityExtProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as SSOPermissionSetAuditParams;
  const limit = params.limit ?? 50;

  // Resolve SSO instance ARN
  let instanceArn = params.instance_arn;
  if (!instanceArn) {
    const instancesResp = await ctx.provider.sso.send(new ListInstancesCommand({}));
    const instances = instancesResp.Instances ?? [];
    if (instances.length === 0) throw noDataError("SSO instances", "IAM Identity Center");
    instanceArn = instances[0]!.InstanceArn!;
  }

  // List permission sets
  const psResp = await ctx.provider.sso.send(new ListPermissionSetsCommand({
    InstanceArn: instanceArn,
    MaxResults: limit,
  }));
  const permissionSetArns = psResp.PermissionSets ?? [];
  if (permissionSetArns.length === 0) throw noDataError("permission sets", "IAM Identity Center");

  // Describe each permission set
  const details = await Promise.allSettled(
    permissionSetArns.map(arn =>
      ctx.provider.sso.send(new DescribePermissionSetCommand({
        InstanceArn: instanceArn,
        PermissionSetArn: arn,
      }))
    )
  );

  const headers = ["Name", "ARN", "SessionDuration", "Description"];
  const rows: Record<string, string>[] = [];
  const longSessionSets: string[] = [];

  for (const d of details) {
    if (d.status === "fulfilled") {
      const ps = d.value.PermissionSet;
      if (!ps) continue;
      const duration = ps.SessionDuration ?? "PT1H";
      const durationHours = parseDurationHours(duration);
      if (durationHours > 8) longSessionSets.push(ps.Name ?? ps.PermissionSetArn ?? "");
      rows.push({
        Name: sanitizeForOutput(ps.Name ?? ""),
        ARN: sanitizeForOutput(ps.PermissionSetArn ?? ""),
        SessionDuration: sanitizeForOutput(duration),
        Description: sanitizeForOutput(ps.Description ?? ""),
      });
    }
  }

  let content = `## SSO Permission Set Audit (${rows.length} sets)\n\n`;
  content += `Instance: ${sanitizeForOutput(instanceArn)}\n`;
  if (longSessionSets.length > 0) {
    content += `\nWARNING: ${longSessionSets.length} permission set(s) with session > 8h: ${longSessionSets.join(", ")}\n`;
  }
  content += `\n${formatCSV(headers, rows)}`;

  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, rows.length, rows.length, 0);
  return {
    content: trimmed,
    hints: [
      "Use tl_sso_account_assignment_review to see which accounts use each permission set",
      "Permission sets with session duration > 8h may violate least-privilege principles",
    ],
    pagination,
  };
};

function parseDurationHours(isoDuration: string): number {
  const match = isoDuration.match(/PT(?:(\d+)H)?(?:(\d+)M)?/);
  if (!match) return 1;
  const hours = parseInt(match[1] ?? "0", 10);
  const minutes = parseInt(match[2] ?? "0", 10);
  return hours + minutes / 60;
}
