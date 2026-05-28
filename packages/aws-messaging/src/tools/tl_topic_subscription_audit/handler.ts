import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsMessagingProvider } from "../../adapter/client.js";
import type { TopicSubscriptionAuditParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { validateRequiredString } from "../../formatter/errors.js";
import { ListSubscriptionsByTopicCommand } from "@aws-sdk/client-sns";

export const topicSubscriptionAuditHandler: (params: unknown, ctx: ToolContext<AwsMessagingProvider>) => Promise<ToolResult> = async (rawParams, ctx) => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "topic_arn");
  const params = rawParams as unknown as TopicSubscriptionAuditParams;
  const resp = await ctx.provider.sns.send(new ListSubscriptionsByTopicCommand({ TopicArn: params.topic_arn }));
  const subs = resp.Subscriptions ?? [];
  const sections: string[] = [];
  sections.push(`## Topic Subscription Audit (${subs.length} subscriptions)`);
  for (const sub of subs) {
    const proto = sanitizeForOutput(sub.Protocol ?? "");
    const endpoint = sanitizeForOutput(sub.Endpoint ?? "");
    sections.push(`  ${proto}: ${endpoint}`);
  }
  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_sns_delivery_status for delivery feedback config"], pagination };
};
