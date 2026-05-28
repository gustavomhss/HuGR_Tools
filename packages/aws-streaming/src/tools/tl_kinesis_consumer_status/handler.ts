import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsStreamingProvider } from "../../adapter/client.js";
import type { KinesisConsumerStatusParams } from "./schema.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import {
  ListStreamConsumersCommand,
  DescribeStreamConsumerCommand,
} from "@aws-sdk/client-kinesis";

export const kinesisConsumerStatusHandler = async (
  rawParams: KinesisConsumerStatusParams,
  ctx: ToolContext<AwsStreamingProvider>,
): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "stream_arn");
  const params = rawParams as unknown as KinesisConsumerStatusParams;

  const listResp = await ctx.provider.kinesis.send(
    new ListStreamConsumersCommand({ StreamARN: params.stream_arn, MaxResults: 100 }),
  );

  const consumers = listResp.Consumers ?? [];

  if (consumers.length === 0) {
    throw noDataError("enhanced fan-out consumers", "this stream");
  }

  // Fetch details for each consumer
  const detailPromises = consumers.map((c) =>
    ctx.provider.kinesis.send(
      new DescribeStreamConsumerCommand({
        StreamARN: params.stream_arn,
        ConsumerName: c.ConsumerName,
      }),
    ),
  );
  const detailResults = await Promise.allSettled(detailPromises);

  const sections: string[] = [];
  const streamName = sanitizeForOutput(
    params.stream_arn.split("/").pop() ?? params.stream_arn,
  );
  sections.push(`## Kinesis Consumers: ${streamName} (${consumers.length})`);

  for (let i = 0; i < consumers.length; i++) {
    const consumer = consumers[i]!;
    const detail = detailResults[i];

    const name = sanitizeForOutput(consumer.ConsumerName ?? "unknown");
    const status = sanitizeForOutput(consumer.ConsumerStatus ?? "unknown");
    const created = sanitizeForOutput(
      consumer.ConsumerCreationTimestamp?.toISOString() ?? "unknown",
    );

    sections.push(`\n### ${name}`);
    sections.push(`  Status: ${status}`);
    sections.push(`  Created: ${created}`);
    sections.push(`  ARN: ${sanitizeForOutput(consumer.ConsumerARN ?? "")}`);

    if (detail?.status === "fulfilled") {
      const desc = detail.value.ConsumerDescription;
      if (desc) {
        sections.push(`  Detail Status: ${sanitizeForOutput(desc.ConsumerStatus ?? "")}`);
      }
    }

    // Health flag
    if (status !== "ACTIVE") {
      sections.push(`  WARNING: Consumer is ${status} (expected ACTIVE)`);
    }
  }

  // Summary assessment
  sections.push("\n## Assessment");
  const activeCount = consumers.filter((c) => c.ConsumerStatus === "ACTIVE").length;
  const nonActiveCount = consumers.length - activeCount;

  if (nonActiveCount === 0) {
    sections.push(`All ${consumers.length} consumers are ACTIVE.`);
  } else {
    sections.push(`WARNING: ${nonActiveCount}/${consumers.length} consumers are NOT active.`);
  }

  if (consumers.length >= 20) {
    sections.push(`NOTE: ${consumers.length} enhanced fan-out consumers. Max is 20 per stream.`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, consumers.length, consumers.length, 0,
  );

  return {
    content: trimmed,
    hints: [
      "Use tl_kinesis_stream_health for overall stream health",
      "Use tl_kinesis_shard_utilization to check shard-level throughput",
      ...(consumers.length >= 18 ? ["WARNING: Near 20-consumer limit per stream. Consider shared throughput consumers."] : []),
    ],
    pagination,
  };
};
