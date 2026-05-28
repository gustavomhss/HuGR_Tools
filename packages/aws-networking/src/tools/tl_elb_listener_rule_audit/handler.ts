import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsNetworkingProvider } from "../../adapter/client.js";
import type { ElbListenerRuleAuditParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { validateRequiredString } from "../../formatter/errors.js";
import {
  DescribeListenersCommand,
  DescribeRulesCommand,
} from "@aws-sdk/client-elastic-load-balancing-v2";

export const elbListenerRuleAuditHandler = async (params: ElbListenerRuleAuditParams, ctx: ToolContext<AwsNetworkingProvider>): Promise<ToolResult> => {
  validateRequiredString(params as Record<string, unknown>, "load_balancer_arn");

  const listenersResp = await ctx.provider.elb.send(
    new DescribeListenersCommand({ LoadBalancerArn: params.load_balancer_arn }),
  );
  const listeners = listenersResp.Listeners ?? [];

  const sections: string[] = [];
  sections.push(`## Listener Rule Audit (${listeners.length} listeners)`);

  for (const listener of listeners) {
    const port = listener.Port ?? 0;
    const proto = sanitizeForOutput(listener.Protocol ?? "");
    sections.push("");
    sections.push(`### ${proto}:${port}`);

    const rulesResp = await ctx.provider.elb.send(
      new DescribeRulesCommand({ ListenerArn: listener.ListenerArn }),
    );
    for (const rule of rulesResp.Rules ?? []) {
      const priority = sanitizeForOutput(rule.Priority ?? "default");
      const conditions = (rule.Conditions ?? [])
        .map(c => `${c.Field}=${(c.Values ?? []).join(",")}`)
        .join("; ");
      const actions = (rule.Actions ?? []).map(a => sanitizeForOutput(a.Type ?? "")).join(", ");
      sections.push(`  Priority ${priority}: ${conditions || "default"} -> ${actions}`);
    }
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_elb_security_policy_audit for TLS policy review"], pagination };
};
