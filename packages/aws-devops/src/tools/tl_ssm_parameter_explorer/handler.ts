import type { ToolContext } from "@hugr/kernel/tool";
import type { AwsDevopsProvider } from "../../adapter/client.js";
import type { SsmParameterExplorerParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { DescribeParametersCommand } from "@aws-sdk/client-ssm";

export const ssmParameterExplorerHandler = async (rawParams: SsmParameterExplorerParams, ctx: ToolContext<AwsDevopsProvider>) => {
  const params = rawParams;
  const input = params.path_prefix
    ? { ParameterFilters: [{ Key: "Path", Option: "Recursive", Values: [params.path_prefix] }] }
    : {};
  const resp = await ctx.provider.ssm.send(new DescribeParametersCommand(input));
  const parameters = resp.Parameters ?? [];
  const sections: string[] = [];
  sections.push(`## SSM Parameter Explorer (${parameters.length})`);
  for (const param of parameters) {
    const name = sanitizeForOutput(param.Name ?? "");
    const type = sanitizeForOutput(param.Type ?? "");
    const ver = param.Version ?? 0;
    sections.push(`  ${name}: ${type} (v${ver})`);
  }
  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_ssm_fleet_compliance for managed instance status"], pagination };
};
