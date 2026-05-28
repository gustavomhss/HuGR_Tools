import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsMessagingProvider } from "../../adapter/client.js";
import type { SnsDeliveryStatusParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { validateRequiredString } from "../../formatter/errors.js";
import { GetTopicAttributesCommand } from "@aws-sdk/client-sns";

export const snsDeliveryStatusHandler: (params: unknown, ctx: ToolContext<AwsMessagingProvider>) => Promise<ToolResult> = async (rawParams, ctx) => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "topic_arn");
  const params = rawParams as unknown as SnsDeliveryStatusParams;
  const resp = await ctx.provider.sns.send(new GetTopicAttributesCommand({ TopicArn: params.topic_arn }));
  const attrs = resp.Attributes ?? {};
  const name = sanitizeForOutput(params.topic_arn.split(":").pop() ?? "");
  const sections: string[] = [];
  sections.push(`## SNS Delivery Status: ${name}`);
  sections.push(`Subscriptions: ${attrs.SubscriptionsConfirmed ?? "0"} confirmed`);
  const hasFeedback = attrs.HTTPSuccessFeedbackRoleArn ? "configured" : "not configured";
  sections.push(`Delivery feedback: ${hasFeedback}`);
  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_topic_subscription_audit for subscription details"], pagination };
};
