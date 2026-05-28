import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsMessagingProvider } from "../../adapter/client.js";
import type { SqsQueueInventoryParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { ListQueuesCommand, GetQueueAttributesCommand } from "@aws-sdk/client-sqs";

export const sqsQueueInventoryHandler: (params: unknown, ctx: ToolContext<AwsMessagingProvider>) => Promise<ToolResult> = async (rawParams, ctx) => {
  const params = rawParams as unknown as SqsQueueInventoryParams;

  const input = params.queue_name_prefix ? { QueueNamePrefix: params.queue_name_prefix } : {};
  const queuesResp = await ctx.provider.sqs.send(new ListQueuesCommand(input));
  const urls = queuesResp.QueueUrls ?? [];
  if (urls.length === 0) throw noDataError("SQS queues", "this account/region");

  const sections: string[] = [];
  sections.push(`## SQS Queue Inventory (${urls.length})`);

  for (const url of urls) {
    const name = sanitizeForOutput(url.split("/").pop() ?? "");
    const attrsResp = await ctx.provider.sqs.send(
      new GetQueueAttributesCommand({ QueueUrl: url, AttributeNames: ["All"] }),
    );
    const a = attrsResp.Attributes ?? {};
    const visible = a.ApproximateNumberOfMessages ?? "0";
    const inFlight = a.ApproximateNumberOfMessagesNotVisible ?? "0";
    const delayed = a.ApproximateNumberOfMessagesDelayed ?? "0";
    sections.push(`\n  ${name}: ${visible} visible, ${inFlight} in-flight, ${delayed} delayed`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_sqs_consumer_health for consumer health analysis"], pagination };
};
