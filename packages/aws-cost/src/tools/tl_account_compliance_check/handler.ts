import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsCostProvider } from "../../adapter/client.js";
import type { AccountComplianceCheckParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { ListAccountsCommand, ListPoliciesForTargetCommand } from "@aws-sdk/client-organizations";

export const accountComplianceCheckHandler = async (
  rawParams: AccountComplianceCheckParams,
  ctx: ToolContext<AwsCostProvider>,
): Promise<ToolResult> => {
  const params = rawParams;
  const limit = params.limit ?? 20;

  const accountsResp = await ctx.provider.organizations.send(new ListAccountsCommand({ MaxResults: Math.min(limit, 20) }));
  const accounts = accountsResp.Accounts ?? [];

  if (accounts.length === 0) {
    throw noDataError("accounts", "this organization");
  }

  const checks = await Promise.allSettled(
    accounts.slice(0, 10).map(async a => {
      const scps = await ctx.provider.organizations.send(
        new ListPoliciesForTargetCommand({ TargetId: a.Id!, Filter: "SERVICE_CONTROL_POLICY", MaxResults: 5 }),
      );
      return { account: a, scpCount: (scps.Policies ?? []).length };
    }),
  );

  const sections: string[] = [];
  sections.push("## Account Compliance Check");
  sections.push(`Accounts checked: ${checks.length}`);
  sections.push("");

  let compliant = 0;
  let nonCompliant = 0;
  const headers = ["AccountId", "Name", "Status", "SCPs", "HasEmail"];
  const rows: Array<Record<string, string>> = [];

  for (const check of checks) {
    if (check.status !== "fulfilled") continue;
    const { account, scpCount } = check.value;
    const hasEmail = !!(account.Email && account.Email.length > 0);
    const isCompliant = scpCount > 0 && hasEmail && account.Status === "ACTIVE";
    if (isCompliant) compliant++; else nonCompliant++;

    rows.push({
      AccountId: sanitizeForOutput(account.Id ?? ""),
      Name: sanitizeForOutput(account.Name ?? ""),
      Status: isCompliant ? "COMPLIANT" : "NON-COMPLIANT",
      SCPs: String(scpCount),
      HasEmail: hasEmail ? "Yes" : "No",
    });
  }

  sections.push(`Compliant: ${compliant} | Non-compliant: ${nonCompliant}`);
  sections.push("");
  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, accounts.length, rows.length, 0);

  return {
    content: trimmed,
    hints: [
      "Use tl_scp_policy_audit to review SCP policy details",
      "Use tl_account_structure_overview for full account listing",
      ...(nonCompliant > 0 ? [`${nonCompliant} account(s) are non-compliant — review SCP attachments`] : []),
    ],
    pagination,
  };
};
