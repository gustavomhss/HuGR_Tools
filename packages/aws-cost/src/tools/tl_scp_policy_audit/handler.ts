import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsCostProvider } from "../../adapter/client.js";
import type { SCPPolicyAuditParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { ListPoliciesCommand, DescribePolicyCommand } from "@aws-sdk/client-organizations";

export const scpPolicyAuditHandler = async (
  rawParams: SCPPolicyAuditParams,
  ctx: ToolContext<AwsCostProvider>,
): Promise<ToolResult> => {
  const params = rawParams;
  const limit = params.limit ?? 20;

  const policiesResp = await ctx.provider.organizations.send(new ListPoliciesCommand({ Filter: "SERVICE_CONTROL_POLICY", MaxResults: Math.min(limit, 20) }));
  const policies = policiesResp.Policies ?? [];

  if (policies.length === 0) {
    throw noDataError("SCP policies", "this organization");
  }

  // Fetch details for first 5 policies
  const detailed = await Promise.allSettled(
    policies.slice(0, 5).map(p =>
      ctx.provider.organizations.send(new DescribePolicyCommand({ PolicyId: p.Id! }))
    ),
  );

  const sections: string[] = [];
  sections.push("## Service Control Policy Audit");
  sections.push(`Total SCPs: ${policies.length}`);
  sections.push("");

  const headers = ["PolicyId", "Name", "Description", "AwsManaged"];
  const rows = policies.map(p => ({
    PolicyId: sanitizeForOutput(p.Id ?? ""),
    Name: sanitizeForOutput(p.Name ?? ""),
    Description: sanitizeForOutput(p.Description ?? "").slice(0, 60),
    AwsManaged: p.AwsManaged ? "Yes" : "No",
  }));
  sections.push(formatCSV(headers, rows));
  sections.push("");

  // Show policy content snippets
  for (const d of detailed) {
    if (d.status === "fulfilled" && d.value.Policy) {
      const policy = d.value.Policy;
      sections.push(`### ${sanitizeForOutput(policy.PolicySummary?.Name ?? "")}`);
      const contentStr = policy.Content ?? "";
      sections.push(`Content length: ${contentStr.length} chars`);
      if (contentStr.length > 0) {
        const snippet = contentStr.slice(0, 200);
        sections.push(`Preview: ${sanitizeForOutput(snippet)}`);
      }
      sections.push("");
    }
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, policies.length, rows.length, 0);

  return {
    content: trimmed,
    hints: [
      "Use tl_account_compliance_check to verify account compliance",
      "SCPs with Deny statements restrict what member accounts can do",
    ],
    pagination,
  };
};
