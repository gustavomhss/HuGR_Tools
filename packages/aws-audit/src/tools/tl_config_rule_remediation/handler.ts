import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsAuditProvider } from "../../adapter/client.js";
import type { ConfigRuleRemediationParams } from "./schema.js";
import { validateRequiredString } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { DescribeRemediationConfigurationsCommand } from "@aws-sdk/client-config-service";

export const configRuleRemediationHandler = async (rawParams: ConfigRuleRemediationParams, ctx: ToolContext<AwsAuditProvider>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "rule_name");
  const params = rawParams as unknown as ConfigRuleRemediationParams;

  const resp = await ctx.provider.config.send(new DescribeRemediationConfigurationsCommand({ ConfigRuleNames: [params.rule_name] }));
  const configs = resp.RemediationConfigurations ?? [];

  const sections: string[] = [];
  sections.push(`## Remediation: ${sanitizeForOutput(params.rule_name)}`);

  if (configs.length === 0) {
    sections.push("No remediation actions configured for this rule.");
    sections.push("Consider setting up automatic remediation using SSM Automation.");
  } else {
    for (const c of configs) {
      sections.push("");
      sections.push(`Target: ${sanitizeForOutput(c.TargetId ?? "")} (${sanitizeForOutput(c.TargetType ?? "")})`);
      sections.push(`Automatic: ${c.Automatic ? "YES" : "NO"}`);
      sections.push(`Max Attempts: ${c.MaximumAutomaticAttempts ?? "N/A"} | Retry: ${c.RetryAttemptSeconds ?? "N/A"}s`);
    }
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_remediation_status for execution status", "Use tl_config_rule_detail for rule configuration"], pagination };
};
