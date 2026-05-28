import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsMessagingProvider } from "../../adapter/client.js";
import type { DlqOverflowAlertParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { ListQueuesCommand, GetQueueAttributesCommand } from "@aws-sdk/client-sqs";

export const dlqOverflowAlertHandler: (params: unknown, ctx: ToolContext<AwsMessagingProvider>) => Promise<ToolResult> = async (rawParams, ctx) => {
  const params = rawParams as unknown as DlqOverflowAlertParams;
  const threshold = params.dlq_threshold ?? 10;

  const queuesResp = await ctx.provider.sqs.send(new ListQueuesCommand({}));
  const urls = (queuesResp.QueueUrls ?? []).filter(u => u.toLowerCase().includes("dlq") || u.toLowerCase().includes("dead"));

  const sections: string[] = [];
  sections.push(`## DLQ Overflow Alert (threshold: ${threshold})`);

  for (const url of urls) {
    const name = sanitizeForOutput(url.split("/").pop() ?? "");
    const attrsResp = await ctx.provider.sqs.send(
      new GetQueueAttributesCommand({ QueueUrl: url, AttributeNames: ["All"] }),
    );
    const a = attrsResp.Attributes ?? {};
    const depth = parseInt(a.ApproximateNumberOfMessages ?? "0", 10);
    const alert = depth >= threshold ? " OVERFLOW" : "";
    sections.push(`  ${name}: ${depth} messages${alert}`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_cross_service_dead_letter for cross-service DLQ analysis"], pagination };
};
