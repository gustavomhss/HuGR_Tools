import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsAuditProvider } from "../../adapter/client.js";
import type { ConfigDriftDetectorParams } from "./schema.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { GetDiscoveredResourceCountsCommand, DescribeComplianceByResourceCommand } from "@aws-sdk/client-config-service";

export const configDriftDetectorHandler = async (rawParams: ConfigDriftDetectorParams, ctx: ToolContext<AwsAuditProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as ConfigDriftDetectorParams;

  const resp = await ctx.provider.config.send(new DescribeComplianceByResourceCommand({
    ComplianceTypes: ["NON_COMPLIANT"],
    ResourceType: params.resource_type,
    Limit: 50,
  }));

  const resources = resp.ComplianceByResources ?? [];

  const sections: string[] = [];
  sections.push(`## Config Drift Detection${params.resource_type ? ` (${sanitizeForOutput(params.resource_type)})` : ""}`);

  if (resources.length === 0) {
    sections.push("No configuration drift detected. All evaluated resources are compliant.");
  } else {
    sections.push(`Drifted Resources: ${resources.length}`);
    const headers = ["ResourceId", "ResourceType", "Compliance"];
    const rows = resources.map(r => ({
      ResourceId: sanitizeForOutput(r.ResourceId ?? ""),
      ResourceType: sanitizeForOutput(r.ResourceType ?? ""),
      Compliance: sanitizeForOutput(r.Compliance?.ComplianceType ?? ""),
    }));
    sections.push("");
    sections.push(formatCSV(headers, rows));
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, resources.length, resources.length, 0);
  return { content: trimmed, hints: ["Use tl_resource_compliance_lookup for specific resource details", "Use tl_config_rule_remediation for remediation"], pagination };
};
