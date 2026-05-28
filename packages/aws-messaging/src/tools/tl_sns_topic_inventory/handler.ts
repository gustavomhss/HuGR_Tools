import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsMessagingProvider } from "../../adapter/client.js";
import type { SnsTopicInventoryParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { ListTopicsCommand, GetTopicAttributesCommand } from "@aws-sdk/client-sns";

export const snsTopicInventoryHandler: (params: unknown, ctx: ToolContext<AwsMessagingProvider>) => Promise<ToolResult> = async (rawParams, ctx) => {
  const params = rawParams as unknown as SnsTopicInventoryParams;

  const topicsResp = await ctx.provider.sns.send(new ListTopicsCommand({}));
  const topics = topicsResp.Topics ?? [];
  if (topics.length === 0) throw noDataError("SNS topics", "this account/region");

  const shown = topics.slice(0, params.max_topics ?? 50);
  const sections: string[] = [];
  sections.push(`## SNS Topic Inventory (${shown.length}/${topics.length})`);

  for (const topic of shown) {
    const arn = topic.TopicArn ?? "";
    const name = sanitizeForOutput(arn.split(":").pop() ?? "");
    const attrsResp = await ctx.provider.sns.send(new GetTopicAttributesCommand({ TopicArn: arn }));
    const attrs = attrsResp.Attributes ?? {};
    const confirmed = attrs.SubscriptionsConfirmed ?? "0";
    const pending = attrs.SubscriptionsPending ?? "0";
    sections.push(`\n  ${name}: ${confirmed} confirmed, ${pending} pending`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_topic_subscription_audit for subscription details"], pagination };
};
