import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsMessagingProvider } from "../../adapter/client.js";
import type { CrossServiceDeadLetterParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { ListQueuesCommand, GetQueueAttributesCommand } from "@aws-sdk/client-sqs";

export const crossServiceDeadLetterHandler: (params: unknown, ctx: ToolContext<AwsMessagingProvider>) => Promise<ToolResult> = async (rawParams, ctx) => {
  const params = rawParams as unknown as CrossServiceDeadLetterParams;
  const pattern = (params.dlq_name_pattern ?? "dlq").toLowerCase();

  const queuesResp = await ctx.provider.sqs.send(new ListQueuesCommand({}));
  const urls = (queuesResp.QueueUrls ?? []).filter(u => u.toLowerCase().includes(pattern));

  const sections: string[] = [];
  sections.push(`## Cross-Service Dead Letter Analysis (pattern: "${pattern}")`);

  for (const url of urls) {
    const name = sanitizeForOutput(url.split("/").pop() ?? "");
    const attrsResp = await ctx.provider.sqs.send(
      new GetQueueAttributesCommand({ QueueUrl: url, AttributeNames: ["All"] }),
    );
    const a = attrsResp.Attributes ?? {};
    const depth = a.ApproximateNumberOfMessages ?? "0";
    sections.push(`  ${name}: ${depth} messages`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_dlq_overflow_alert for DLQ overflow monitoring"], pagination };
};
