import type { ToolHandler } from "../../server.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { ListQueuesCommand, GetQueueAttributesCommand } from "@aws-sdk/client-sqs";

export const messageDeliveryHealthHandler: ToolHandler = async (_rawParams, ctx) => {
  const queuesResp = await ctx.sqs.send(new ListQueuesCommand({}));
  const urls = queuesResp.QueueUrls ?? [];

  const sections: string[] = [];
  sections.push(`## Message Delivery Health (${urls.length} queues)`);

  for (const url of urls) {
    const name = sanitizeForOutput(url.split("/").pop() ?? "");
    const attrsResp = await ctx.sqs.send(
      new GetQueueAttributesCommand({ QueueUrl: url, AttributeNames: ["All"] }),
    );
    const a = attrsResp.Attributes ?? {};
    const visible = a.ApproximateNumberOfMessages ?? "0";
    const inFlight = a.ApproximateNumberOfMessagesNotVisible ?? "0";
    const delayed = a.ApproximateNumberOfMessagesDelayed ?? "0";
    sections.push(`  ${name}: ${visible} visible, ${inFlight} in-flight, ${delayed} delayed`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_queue_depth_monitor for depth threshold alerts"], pagination };
};
