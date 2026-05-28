import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsNetworkingProvider } from "../../adapter/client.js";
import type { LoadBalancerHealthParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import {
  DescribeLoadBalancersCommand,
  DescribeTargetGroupsCommand,
  DescribeTargetHealthCommand,
} from "@aws-sdk/client-elastic-load-balancing-v2";

export const loadBalancerHealthHandler = async (params: LoadBalancerHealthParams, ctx: ToolContext<AwsNetworkingProvider>): Promise<ToolResult> => {
  const lbInput = params.load_balancer_arn
    ? { LoadBalancerArns: [params.load_balancer_arn] }
    : {};
  const lbResp = await ctx.provider.elb.send(new DescribeLoadBalancersCommand(lbInput));
  const lbs = lbResp.LoadBalancers ?? [];
  if (lbs.length === 0) throw noDataError("load balancers", "this account/region");

  const sections: string[] = [];
  sections.push(`## Load Balancer Health (${lbs.length} LBs)`);

  for (const lb of lbs) {
    const name = sanitizeForOutput(lb.LoadBalancerName ?? "unknown");
    const state = sanitizeForOutput(lb.State?.Code ?? "unknown");
    const scheme = sanitizeForOutput(lb.Scheme ?? "unknown");
    const dns = sanitizeForOutput(lb.DNSName ?? "");
    sections.push("");
    sections.push(`### ${name} (${sanitizeForOutput(lb.Type ?? "unknown")})`);
    sections.push(`State: ${state} | Scheme: ${scheme}`);
    sections.push(`DNS: ${dns}`);

    const tgResp = await ctx.provider.elb.send(
      new DescribeTargetGroupsCommand({ LoadBalancerArn: lb.LoadBalancerArn }),
    );
    const tgs = tgResp.TargetGroups ?? [];
    for (const tg of tgs) {
      const tgName = sanitizeForOutput(tg.TargetGroupName ?? "unknown");
      sections.push(`  TG: ${tgName} (${sanitizeForOutput(tg.Protocol ?? "")}:${tg.Port ?? 0})`);

      const healthResp = await ctx.provider.elb.send(
        new DescribeTargetHealthCommand({ TargetGroupArn: tg.TargetGroupArn }),
      );
      for (const th of healthResp.TargetHealthDescriptions ?? []) {
        const tId = sanitizeForOutput(th.Target?.Id ?? "");
        const tState = sanitizeForOutput(th.TargetHealth?.State ?? "unknown");
        sections.push(`    ${tId}: ${tState}`);
      }
    }
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  const hints = ["Use tl_target_group_drain to inspect draining targets"];
  return { content: trimmed, hints, pagination };
};
