import type { ToolContext } from "@hugr/kernel/tool";
import type { AwsDevopsProvider } from "../../adapter/client.js";
import type { AutoscalingCapacityReviewParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { DescribeAutoScalingGroupsCommand } from "@aws-sdk/client-auto-scaling";

export const autoscalingCapacityReviewHandler = async (rawParams: AutoscalingCapacityReviewParams, ctx: ToolContext<AwsDevopsProvider>) => {
  const params = rawParams;
  const input = params.group_name ? { AutoScalingGroupNames: [params.group_name] } : {};
  const resp = await ctx.provider.autoscaling.send(new DescribeAutoScalingGroupsCommand(input));
  const groups = resp.AutoScalingGroups ?? [];
  if (groups.length === 0) throw noDataError("Auto Scaling groups", "this account/region");

  const sections: string[] = [];
  sections.push(`## Auto Scaling Capacity Review (${groups.length})`);
  for (const g of groups) {
    const name = sanitizeForOutput(g.AutoScalingGroupName ?? "");
    const instances = g.Instances ?? [];
    const healthy = instances.filter(i => i.HealthStatus === "Healthy").length;
    sections.push(`  ${name}: desired=${g.DesiredCapacity} min=${g.MinSize} max=${g.MaxSize} (${healthy}/${instances.length} healthy)`);
    for (const inst of instances) {
      sections.push(`    ${sanitizeForOutput(inst.InstanceId ?? "")}: ${sanitizeForOutput(inst.LifecycleState ?? "")} ${sanitizeForOutput(inst.HealthStatus ?? "")}`);
    }
  }
  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_scaling_policy_analyzer for policy details"], pagination };
};
