import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsAuditProvider } from "../../adapter/client.js";
import type { RemediationStatusParams } from "./schema.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { DescribeRemediationExecutionStatusCommand } from "@aws-sdk/client-config-service";

export const remediationStatusHandler = async (rawParams: RemediationStatusParams, ctx: ToolContext<AwsAuditProvider>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "rule_name");
  const params = rawParams as unknown as RemediationStatusParams;

  const resp = await ctx.provider.config.send(new DescribeRemediationExecutionStatusCommand({ ConfigRuleName: params.rule_name, Limit: params.limit ?? 25 }));
  const statuses = resp.RemediationExecutionStatuses ?? [];

  if (statuses.length === 0) throw noDataError(params.rule_name, "remediation executions");

  const headers = ["ResourceKey", "State", "StepDetails", "InvocationTime"];
  const rows = statuses.map(s => ({
    ResourceKey: sanitizeForOutput(s.ResourceKey?.resourceId ?? ""),
    State: sanitizeForOutput(s.State ?? ""),
    StepDetails: String(s.StepDetails?.length ?? 0) + " steps",
    InvocationTime: sanitizeForOutput(s.InvocationTime?.toISOString() ?? ""),
  }));

  const content = `## Remediation Executions: ${sanitizeForOutput(params.rule_name)} (${rows.length})\n\n${formatCSV(headers, rows)}`;
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, rows.length, rows.length, 0);
  return { content: trimmed, hints: ["Use tl_config_rule_remediation for remediation configuration", "Use tl_non_compliant_resources for current non-compliant resources"], pagination };
};
