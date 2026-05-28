import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsSecurityExtProvider } from "../../adapter/client.js";
import type { FirewallManagerPolicyAuditParams } from "./schema.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { ListPoliciesCommand, GetPolicyCommand, ListComplianceStatusCommand } from "@aws-sdk/client-fms";

export const firewallManagerPolicyAuditHandler = async (rawParams: FirewallManagerPolicyAuditParams, ctx: ToolContext<AwsSecurityExtProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as FirewallManagerPolicyAuditParams;
  const limit = params.limit ?? 25;

  // List all FMS policies
  const listResp = await ctx.provider.fms.send(new ListPoliciesCommand({ MaxResults: limit }));
  const policyList = listResp.PolicyList ?? [];
  if (policyList.length === 0) throw noDataError("Firewall Manager policies", "FMS");

  const policyHeaders = ["PolicyId", "Name", "ServiceType", "AutoRemediation", "ResourceType"];
  const policyRows = policyList.map(p => ({
    PolicyId: sanitizeForOutput(p.PolicyId ?? ""),
    Name: sanitizeForOutput(p.PolicyName ?? ""),
    ServiceType: sanitizeForOutput(p.SecurityServiceType ?? ""),
    AutoRemediation: String(p.RemediationEnabled ?? false),
    ResourceType: sanitizeForOutput(p.ResourceType ?? ""),
  }));

  let content = `## Firewall Manager Policies (${policyRows.length})\n\n`;
  const noRemediationCount = policyList.filter(p => !p.RemediationEnabled).length;
  if (noRemediationCount > 0) {
    content += `WARNING: ${noRemediationCount} policy(ies) without auto-remediation\n\n`;
  }
  content += formatCSV(policyHeaders, policyRows);

  // If a specific policy is requested, get details and compliance
  const targetPolicyId = params.policy_id ?? (policyList.length === 1 ? policyList[0]?.PolicyId : undefined);
  if (targetPolicyId) {
    // Get policy detail
    const policyResp = await ctx.provider.fms.send(new GetPolicyCommand({ PolicyId: targetPolicyId }));
    const policy = policyResp.Policy;
    if (policy) {
      content += `\n\n### Policy Detail: ${sanitizeForOutput(policy.PolicyName ?? "")}\n`;
      content += `Service: ${sanitizeForOutput(policy.SecurityServicePolicyData?.Type ?? "")}\n`;
      content += `Auto-Remediation: ${policy.RemediationEnabled ? "ENABLED" : "DISABLED"}\n`;
      content += `Exclude resource tags: ${(policy.ExcludeResourceTags ?? false) ? "Yes" : "No"}\n`;
    }

    // Get compliance status for this policy
    const compResp = await ctx.provider.fms.send(new ListComplianceStatusCommand({ PolicyId: targetPolicyId, MaxResults: 50 }));
    const compMembers = compResp.PolicyComplianceStatusList ?? [];
    if (compMembers.length > 0) {
      const compHeaders = ["AccountId", "Status", "Violators"];
      const compRows = compMembers.map(m => {
        const evalResults = m.EvaluationResults ?? [];
        const nonCompEvals = evalResults.filter(e => e.ComplianceStatus === "NON_COMPLIANT");
        const overallStatus = nonCompEvals.length > 0 ? "NON_COMPLIANT" : "COMPLIANT";
        const violatorCount = evalResults.reduce((sum, e) => sum + (e.ViolatorCount ?? 0), 0);
        return {
          AccountId: sanitizeForOutput(m.MemberAccount ?? ""),
          Status: overallStatus,
          Violators: String(violatorCount),
        };
      });

      const nonCompliant = compRows.filter(r => r.Status === "NON_COMPLIANT").length;
      content += `\n### Compliance (${compMembers.length} accounts, ${nonCompliant} non-compliant)\n\n`;
      content += formatCSV(compHeaders, compRows);
    }
  }

  const budget = getTokenBudget("detailed");
  const totalItems = policyRows.length;
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, totalItems, totalItems, 0);
  return {
    content: trimmed,
    hints: [
      "Provide policy_id for compliance status and detailed policy configuration",
      "Policies without auto-remediation require manual intervention for violations",
    ],
    pagination,
  };
};
