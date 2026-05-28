import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsAuditProvider } from "../../adapter/client.js";
import type { NonCompliantResourcesParams } from "./schema.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { DescribeComplianceByResourceCommand } from "@aws-sdk/client-config-service";

export const nonCompliantResourcesHandler = async (rawParams: NonCompliantResourcesParams, ctx: ToolContext<AwsAuditProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as NonCompliantResourcesParams;
  const resp = await ctx.provider.config.send(new DescribeComplianceByResourceCommand({ ComplianceTypes: ["NON_COMPLIANT"], Limit: params.limit ?? 50 }));
  const resources = resp.ComplianceByResources ?? [];
  if (resources.length === 0) throw noDataError("non-compliant resources", "AWS Config");

  const headers = ["ResourceId", "ResourceType", "Compliance"];
  const rows: Record<string, string>[] = resources.map(r => ({
    ResourceId: sanitizeForOutput(r.ResourceId ?? ""), ResourceType: sanitizeForOutput(r.ResourceType ?? ""), Compliance: sanitizeForOutput(r.Compliance?.ComplianceType ?? ""),
  }));

  const content = `## Non-Compliant Resources (${rows.length})\n\n${formatCSV(headers, rows)}`;
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, rows.length, rows.length, 0);
  return { content: trimmed, hints: ["Use tl_resource_compliance_lookup for specific resource compliance", "Use tl_config_rule_remediation for remediation actions"], pagination };
};
