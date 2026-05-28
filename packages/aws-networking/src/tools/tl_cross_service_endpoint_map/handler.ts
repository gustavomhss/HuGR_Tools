import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsNetworkingProvider } from "../../adapter/client.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { DescribeLoadBalancersCommand } from "@aws-sdk/client-elastic-load-balancing-v2";

export const crossServiceEndpointMapHandler = async (_params: Record<string, unknown>, ctx: ToolContext<AwsNetworkingProvider>): Promise<ToolResult> => {
  const lbResp = await ctx.provider.elb.send(new DescribeLoadBalancersCommand({}));
  const lbs = lbResp.LoadBalancers ?? [];
  const sections: string[] = [];
  sections.push(`## Cross-Service Endpoint Map`);
  sections.push(`\n### Load Balancers (${lbs.length})`);
  for (const lb of lbs) {
    const name = sanitizeForOutput(lb.LoadBalancerName ?? "");
    const scheme = sanitizeForOutput(lb.Scheme ?? "");
    const dns = sanitizeForOutput(lb.DNSName ?? "");
    sections.push(`  ${name}: ${dns} (${scheme})`);
  }
  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_load_balancer_health for LB health details"], pagination };
};
