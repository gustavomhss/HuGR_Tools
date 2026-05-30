import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsSecurityExtProvider } from "../../adapter/client.js";
import type { SSOAccountAssignmentReviewParams } from "./schema.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { resolveMaxPages } from "@hugr-datadog/shared/aws/pagination";
import { ListAccountAssignmentsCommand } from "@aws-sdk/client-sso-admin";

export const ssoAccountAssignmentReviewHandler = async (rawParams: SSOAccountAssignmentReviewParams, ctx: ToolContext<AwsSecurityExtProvider>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "instance_arn");
  validateRequiredString(p, "permission_set_arn");
  validateRequiredString(p, "account_id");
  const params = rawParams;

  // Paginate through assignments with page cap + cursor support
  const allAssignments: Array<{ PrincipalId?: string; PrincipalType?: string; PermissionSetArn?: string; AccountId?: string }> = [];
  const MAX_PAGES = resolveMaxPages(ctx.env);
  let nextToken: string | undefined = params.cursor;
  let truncated = false;
  let page = 0;

  do {
    const resp = await ctx.provider.sso.send(new ListAccountAssignmentsCommand({
      InstanceArn: params.instance_arn,
      PermissionSetArn: params.permission_set_arn,
      AccountId: params.account_id,
      MaxResults: 100,
      NextToken: nextToken,
    }));
    const assignments = resp.AccountAssignments ?? [];
    allAssignments.push(...assignments);
    nextToken = resp.NextToken;
    page++;
    if (page >= MAX_PAGES && nextToken) { truncated = true; break; }
  } while (nextToken);

  if (allAssignments.length === 0) throw noDataError("account assignments", "IAM Identity Center");

  const headers = ["PrincipalId", "PrincipalType", "PermissionSetArn", "AccountId"];
  const rows = allAssignments.map(a => ({
    PrincipalId: sanitizeForOutput(a.PrincipalId ?? ""),
    PrincipalType: sanitizeForOutput(a.PrincipalType ?? ""),
    PermissionSetArn: sanitizeForOutput(a.PermissionSetArn ?? ""),
    AccountId: sanitizeForOutput(a.AccountId ?? ""),
  }));

  const userCount = allAssignments.filter(a => a.PrincipalType === "USER").length;
  const groupCount = allAssignments.filter(a => a.PrincipalType === "GROUP").length;

  let content = `## SSO Account Assignments (${rows.length})\n\n`;
  content += `Account: ${sanitizeForOutput(params.account_id)}\n`;
  content += `Permission Set: ${sanitizeForOutput(params.permission_set_arn)}\n`;
  content += `Users: ${userCount} | Groups: ${groupCount}\n\n`;
  content += formatCSV(headers, rows);

  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, rows.length, rows.length, 0);

  const baseHints = [
    "Use tl_sso_permission_set_audit to review all permission sets",
    "Group-based assignments are preferred over direct user assignments for scalability",
  ];
  const hints = truncated
    ? [...baseHints, `Output truncated at ${MAX_PAGES} pages — pass cursor=${nextToken} to continue.`]
    : baseHints;

  const finalPagination = {
    ...pagination,
    ...(truncated && nextToken ? { nextCursor: nextToken, hasMore: true } : { hasMore: false }),
  };

  return {
    content: trimmed,
    hints,
    pagination: finalPagination,
  };
};
