import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsMessagingProvider } from "../../adapter/client.js";
import type { SqsConsumerHealthParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { validateRequiredString } from "../../formatter/errors.js";
import { GetQueueAttributesCommand } from "@aws-sdk/client-sqs";

export const sqsConsumerHealthHandler: (params: unknown, ctx: ToolContext<AwsMessagingProvider>) => Promise<ToolResult> = async (rawParams, ctx) => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "queue_url");
  const params = rawParams as unknown as SqsConsumerHealthParams;
  const resp = await ctx.provider.sqs.send(new GetQueueAttributesCommand({ QueueUrl: params.queue_url, AttributeNames: ["All"] }));
  const a = resp.Attributes ?? {};
  const name = sanitizeForOutput(params.queue_url.split("/").pop() ?? "");
  const sections: string[] = [];
  sections.push(`## SQS Consumer Health: ${name}`);
  sections.push(`Visible: ${a.ApproximateNumberOfMessages ?? "0"}`);
  sections.push(`In-flight: ${a.ApproximateNumberOfMessagesNotVisible ?? "0"}`);
  sections.push(`Delayed: ${a.ApproximateNumberOfMessagesDelayed ?? "0"}`);
  sections.push(`Visibility timeout: ${a.VisibilityTimeout ?? "0"}s`);
  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_queue_depth_monitor for depth monitoring"], pagination };
};
