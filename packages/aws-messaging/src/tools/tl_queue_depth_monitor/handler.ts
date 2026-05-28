import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsMessagingProvider } from "../../adapter/client.js";
import type { QueueDepthMonitorParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { ListQueuesCommand, GetQueueAttributesCommand } from "@aws-sdk/client-sqs";

export const queueDepthMonitorHandler: (params: unknown, ctx: ToolContext<AwsMessagingProvider>) => Promise<ToolResult> = async (rawParams, ctx) => {
  const params = rawParams as unknown as QueueDepthMonitorParams;
  const threshold = params.threshold ?? 100;

  const queuesResp = await ctx.provider.sqs.send(new ListQueuesCommand({}));
  const urls = queuesResp.QueueUrls ?? [];
  if (urls.length === 0) throw noDataError("SQS queues", "this account/region");

  const sections: string[] = [];
  sections.push(`## Queue Depth Monitor (threshold: ${threshold})`);

  for (const url of urls) {
    const name = sanitizeForOutput(url.split("/").pop() ?? "");
    const attrsResp = await ctx.provider.sqs.send(
      new GetQueueAttributesCommand({ QueueUrl: url, AttributeNames: ["All"] }),
    );
    const a = attrsResp.Attributes ?? {};
    const depth = parseInt(a.ApproximateNumberOfMessages ?? "0", 10);
    const inFlight = a.ApproximateNumberOfMessagesNotVisible ?? "0";
    const alert = depth >= threshold ? " ALERT" : "";
    sections.push(`  ${name}: ${depth} messages, ${inFlight} in-flight${alert}`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_dlq_overflow_alert for dead-letter queue monitoring"], pagination };
};
