import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsCostProvider } from "../../adapter/client.js";
import type { AccountStructureOverviewParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { ListAccountsCommand, DescribeOrganizationCommand } from "@aws-sdk/client-organizations";

export const accountStructureOverviewHandler = async (
  rawParams: AccountStructureOverviewParams,
  ctx: ToolContext<AwsCostProvider>,
): Promise<ToolResult> => {
  const params = rawParams;
  const limit = params.limit ?? 50;

  const [orgResp, accountsResp] = await Promise.all([
    ctx.provider.organizations.send(new DescribeOrganizationCommand({})).catch(() => null),
    ctx.provider.organizations.send(new ListAccountsCommand({ MaxResults: Math.min(limit, 20) })),
  ]);

  const accounts = accountsResp.Accounts ?? [];
  if (accounts.length === 0) {
    throw noDataError("accounts", "this organization");
  }

  const org = orgResp?.Organization;
  const sections: string[] = [];
  sections.push("## Account Structure Overview");
  if (org) {
    sections.push(`Organization ID: ${sanitizeForOutput(org.Id ?? "")}`);
    sections.push(`Master Account: ${sanitizeForOutput(org.MasterAccountId ?? "")}`);
    sections.push(`Feature Set: ${sanitizeForOutput(org.FeatureSet ?? "")}`);
  }
  sections.push(`Accounts: ${accounts.length}`);
  sections.push("");

  const headers = ["AccountId", "Name", "Email", "Status", "JoinedDate"];
  const rows = accounts.map(a => ({
    AccountId: sanitizeForOutput(a.Id ?? ""),
    Name: sanitizeForOutput(a.Name ?? ""),
    Email: sanitizeForOutput(a.Email ?? ""),
    Status: sanitizeForOutput(a.Status ?? ""),
    JoinedDate: sanitizeForOutput(a.JoinedTimestamp?.toISOString().slice(0, 10) ?? ""),
  }));
  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, accounts.length, rows.length, 0);

  return {
    content: trimmed,
    hints: [
      "Use tl_ou_hierarchy_map to see the OU tree structure",
      "Use tl_scp_policy_audit to review Service Control Policies",
      "Use tl_account_compliance_check for compliance status",
    ],
    pagination,
  };
};
