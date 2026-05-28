import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsNetworkingProvider } from "../../adapter/client.js";
import type { TargetGroupDrainParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { validateRequiredString } from "../../formatter/errors.js";
import {
  DescribeTargetGroupsCommand,
  DescribeTargetHealthCommand,
  DescribeTargetGroupAttributesCommand,
} from "@aws-sdk/client-elastic-load-balancing-v2";

export const targetGroupDrainHandler = async (params: TargetGroupDrainParams, ctx: ToolContext<AwsNetworkingProvider>): Promise<ToolResult> => {
  validateRequiredString(params as Record<string, unknown>, "target_group_arn");
  const arn = params.target_group_arn;

  const [rTg, rHealth, rAttrs] = await Promise.allSettled([
    ctx.provider.elb.send(new DescribeTargetGroupsCommand({ TargetGroupArns: [arn] })),
    ctx.provider.elb.send(new DescribeTargetHealthCommand({ TargetGroupArn: arn })),
    ctx.provider.elb.send(new DescribeTargetGroupAttributesCommand({ TargetGroupArn: arn })),
  ]);

  const tg = rTg.status === "fulfilled" ? rTg.value.TargetGroups?.[0] : null;
  const health = rHealth.status === "fulfilled" ? rHealth.value.TargetHealthDescriptions ?? [] : [];
  const attrs = rAttrs.status === "fulfilled" ? rAttrs.value.Attributes ?? [] : [];

  const deregDelay = attrs.find(a => a.Key === "deregistration_delay.timeout_seconds")?.Value ?? "300";
  const sections: string[] = [];
  sections.push(`## Target Group Drain: ${sanitizeForOutput(tg?.TargetGroupName ?? arn)}`);
  sections.push(`Deregistration delay: ${deregDelay}s`);
  sections.push("");

  for (const t of health) {
    const id = sanitizeForOutput(t.Target?.Id ?? "");
    const state = sanitizeForOutput(t.TargetHealth?.State ?? "unknown");
    sections.push(`  ${id}:${t.Target?.Port ?? 0} — ${state}`);
  }

  const draining = health.filter(t => t.TargetHealth?.State === "draining").length;
  sections.push("");
  sections.push(`Total: ${health.length} targets, ${draining} draining`);

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_load_balancer_health for full LB overview"], pagination };
};
