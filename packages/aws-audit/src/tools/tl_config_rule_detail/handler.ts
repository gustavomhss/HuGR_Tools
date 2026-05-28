import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsAuditProvider } from "../../adapter/client.js";
import type { ConfigRuleDetailParams } from "./schema.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { DescribeConfigRulesCommand } from "@aws-sdk/client-config-service";

export const configRuleDetailHandler = async (rawParams: ConfigRuleDetailParams, ctx: ToolContext<AwsAuditProvider>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "rule_name");
  const params = rawParams as unknown as ConfigRuleDetailParams;

  const resp = await ctx.provider.config.send(new DescribeConfigRulesCommand({ ConfigRuleNames: [params.rule_name] })).catch((err: Error) => {
    if (err.name === "NoSuchConfigRuleException" || err.name === "ResourceNotFoundException") throw noDataError(params.rule_name, "AWS Config rules");
    throw err;
  });

  const rules = resp.ConfigRules ?? [];
  if (rules.length === 0) throw noDataError(params.rule_name, "AWS Config rules");

  const rule = rules[0]!;
  const sections: string[] = [];
  sections.push(`## Config Rule: ${sanitizeForOutput(rule.ConfigRuleName ?? params.rule_name)}`);
  sections.push(`State: ${sanitizeForOutput(rule.ConfigRuleState ?? "unknown")} | ARN: ${sanitizeForOutput(rule.ConfigRuleArn ?? "")}`);
  if (rule.Description) sections.push(`Description: ${sanitizeForOutput(rule.Description)}`);
  sections.push("");
  sections.push("## Source");
  sections.push(`Owner: ${sanitizeForOutput(rule.Source?.Owner ?? "unknown")} | ID: ${sanitizeForOutput(rule.Source?.SourceIdentifier ?? "")}`);
  if (rule.Scope?.ComplianceResourceTypes && rule.Scope.ComplianceResourceTypes.length > 0) {
    sections.push("");
    sections.push("## Scope");
    sections.push(`Resources: ${rule.Scope.ComplianceResourceTypes.map(r => sanitizeForOutput(r)).join(", ")}`);
  }
  if (rule.InputParameters) {
    sections.push("");
    sections.push("## Parameters");
    sections.push(sanitizeForOutput(rule.InputParameters));
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

  return { content: trimmed, hints: ["Use tl_non_compliant_resources to see which resources fail this rule", "Use tl_config_rule_remediation for remediation actions"], pagination };
};
