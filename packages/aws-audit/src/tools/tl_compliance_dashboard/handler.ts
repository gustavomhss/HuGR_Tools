import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsAuditProvider } from "../../adapter/client.js";
import type { ComplianceDashboardParams } from "./schema.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { DescribeComplianceByConfigRuleCommand, type ComplianceType } from "@aws-sdk/client-config-service";

export const complianceDashboardHandler = async (rawParams: ComplianceDashboardParams, ctx: ToolContext<AwsAuditProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as ComplianceDashboardParams;

  const complianceTypes: ComplianceType[] | undefined = params.filter_compliant ? ["NON_COMPLIANT" as ComplianceType] : undefined;
  const resp = await ctx.provider.config.send(new DescribeComplianceByConfigRuleCommand({
    ComplianceTypes: complianceTypes,
  }));

  const rules = resp.ComplianceByConfigRules ?? [];
  if (rules.length === 0) throw noDataError("config rules", "AWS Config compliance");

  const headers = ["Rule", "Compliance", "NonCompliant", "Compliant"];
  const rows: Record<string, string>[] = [];
  let totalNonCompliant = 0;

  for (const r of rules) {
    const nc = r.Compliance?.ComplianceContributorCount?.CappedCount ?? 0;
    const cc = r.Compliance?.ComplianceContributorCount?.CapExceeded ? "50+" : String(nc);
    if (r.Compliance?.ComplianceType === "NON_COMPLIANT") totalNonCompliant++;
    rows.push({
      Rule: sanitizeForOutput(r.ConfigRuleName ?? ""),
      Compliance: sanitizeForOutput(r.Compliance?.ComplianceType ?? "unknown"),
      NonCompliant: cc,
      Compliant: sanitizeForOutput(r.Compliance?.ComplianceType === "COMPLIANT" ? "YES" : "NO"),
    });
  }

  const sections: string[] = [];
  sections.push(`## Config Rules Compliance (${rows.length} rules)`);
  sections.push(`Non-Compliant Rules: ${totalNonCompliant}/${rows.length}`);
  sections.push("");
  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, rows.length, rows.length, 0);

  return {
    content: trimmed,
    hints: [
      "Use tl_config_rule_detail for specific rule details",
      "Use tl_non_compliant_resources for resources failing compliance",
      ...(totalNonCompliant > 0 ? [`WARNING: ${totalNonCompliant} rules are NON_COMPLIANT`] : []),
    ],
    pagination,
  };
};
