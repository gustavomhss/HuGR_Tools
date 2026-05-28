import type { ToolContext } from "@hugr/kernel/tool";
import type { AwsDevopsProvider } from "../../adapter/client.js";
import type { ScalingPolicyAnalyzerParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { validateRequiredString } from "../../formatter/errors.js";
import { DescribePoliciesCommand } from "@aws-sdk/client-auto-scaling";

export const scalingPolicyAnalyzerHandler = async (rawParams: ScalingPolicyAnalyzerParams, ctx: ToolContext<AwsDevopsProvider>) => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "auto_scaling_group_name");
  const params = rawParams;
  const resp = await ctx.provider.autoscaling.send(new DescribePoliciesCommand({ AutoScalingGroupName: params.auto_scaling_group_name }));
  const policies = resp.ScalingPolicies ?? [];
  const sections: string[] = [];
  sections.push(`## Scaling Policy Analyzer: ${sanitizeForOutput(params.auto_scaling_group_name)}`);
  for (const pol of policies) {
    const name = sanitizeForOutput(pol.PolicyName ?? "");
    const type = sanitizeForOutput(pol.PolicyType ?? "");
    const target = pol.TargetTrackingConfiguration?.TargetValue ?? 0;
    sections.push(`  ${name}: ${type} (target: ${target})`);
  }
  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_autoscaling_capacity_review for capacity overview"], pagination };
};
