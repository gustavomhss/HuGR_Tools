import type { ToolContext } from "@hugr/kernel/tool";
import type { AwsDevopsProvider } from "../../adapter/client.js";
import type { AsgLaunchConfigAuditParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { DescribeAutoScalingGroupsCommand } from "@aws-sdk/client-auto-scaling";

export const asgLaunchConfigAuditHandler = async (rawParams: AsgLaunchConfigAuditParams, ctx: ToolContext<AwsDevopsProvider>) => {
  const params = rawParams;
  const input = params.group_name ? { AutoScalingGroupNames: [params.group_name] } : {};
  const resp = await ctx.provider.autoscaling.send(new DescribeAutoScalingGroupsCommand(input));
  const groups = resp.AutoScalingGroups ?? [];
  const sections: string[] = [];
  sections.push(`## ASG Launch Config Audit (${groups.length})`);
  for (const g of groups) {
    const name = sanitizeForOutput(g.AutoScalingGroupName ?? "");
    const lt = g.LaunchTemplate;
    const ltName = sanitizeForOutput(lt?.LaunchTemplateName ?? "none");
    const ltVer = sanitizeForOutput(lt?.Version ?? "N/A");
    sections.push(`  ${name}: template=${ltName} version=${ltVer}`);
  }
  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_autoscaling_capacity_review for capacity details"], pagination };
};
