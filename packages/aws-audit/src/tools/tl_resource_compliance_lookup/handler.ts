import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsAuditProvider } from "../../adapter/client.js";
import type { ResourceComplianceLookupParams } from "./schema.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { GetComplianceDetailsByResourceCommand } from "@aws-sdk/client-config-service";

export const resourceComplianceLookupHandler = async (rawParams: ResourceComplianceLookupParams, ctx: ToolContext<AwsAuditProvider>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "resource_id");
  validateRequiredString(p, "resource_type");
  const params = rawParams as unknown as ResourceComplianceLookupParams;

  const resp = await ctx.provider.config.send(new GetComplianceDetailsByResourceCommand({ ResourceId: params.resource_id, ResourceType: params.resource_type }));
  const results = resp.EvaluationResults ?? [];
  if (results.length === 0) throw noDataError(params.resource_id, "AWS Config compliance");

  const headers = ["Rule", "Compliance", "Annotation"];
  const rows: Record<string, string>[] = results.map(r => ({
    Rule: sanitizeForOutput(r.EvaluationResultIdentifier?.EvaluationResultQualifier?.ConfigRuleName ?? ""),
    Compliance: sanitizeForOutput(r.ComplianceType ?? ""),
    Annotation: sanitizeForOutput(r.Annotation ?? ""),
  }));

  const content = `## Compliance: ${sanitizeForOutput(params.resource_id)} (${sanitizeForOutput(params.resource_type)})\n\n${formatCSV(headers, rows)}`;
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, rows.length, rows.length, 0);
  return { content: trimmed, hints: ["Use tl_config_rule_detail for rule details", "Use tl_config_rule_remediation for remediation"], pagination };
};
