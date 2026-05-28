import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsStreamingProvider } from "../../adapter/client.js";
import type { KinesisShardUtilizationParams } from "./schema.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import {
  DescribeStreamSummaryCommand,
  ListShardsCommand,
} from "@aws-sdk/client-kinesis";

export const kinesisShardUtilizationHandler = async (
  rawParams: KinesisShardUtilizationParams,
  ctx: ToolContext<AwsStreamingProvider>,
): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "stream_name");
  const params = rawParams as unknown as KinesisShardUtilizationParams;

  const [summaryResp, shardsResp] = await Promise.allSettled([
    ctx.provider.kinesis.send(new DescribeStreamSummaryCommand({ StreamName: params.stream_name })),
    ctx.provider.kinesis.send(new ListShardsCommand({ StreamName: params.stream_name, MaxResults: 100 })),
  ]);

  if (summaryResp.status === "rejected") {
    const err = summaryResp.reason as Error;
    if (err.name === "ResourceNotFoundException") {
      throw noDataError(params.stream_name, "Kinesis streams");
    }
    throw err;
  }

  const desc = summaryResp.value.StreamDescriptionSummary;
  if (!desc) throw noDataError(params.stream_name, "Kinesis streams");

  const safeName = sanitizeForOutput(desc.StreamName ?? params.stream_name);
  const mode = sanitizeForOutput(desc.StreamModeDetails?.StreamMode ?? "PROVISIONED");
  const openShardCount = desc.OpenShardCount ?? 0;

  const sections: string[] = [];
  sections.push(`## Shard Utilization: ${safeName}`);
  sections.push(`Mode: ${mode} | Open Shards: ${openShardCount}`);

  // Shard details
  const shards = shardsResp.status === "fulfilled" ? (shardsResp.value.Shards ?? []) : [];

  if (shards.length === 0) {
    sections.push("\nNo shard details available.");
  } else {
    const openShards = shards.filter(
      (s) => !s.SequenceNumberRange?.EndingSequenceNumber,
    );
    const closedShards = shards.filter(
      (s) => !!s.SequenceNumberRange?.EndingSequenceNumber,
    );

    sections.push(`\n## Open Shards (${openShards.length})`);
    for (const shard of openShards) {
      const id = sanitizeForOutput(shard.ShardId ?? "");
      const hashStart = shard.HashKeyRange?.StartingHashKey ?? "0";
      const hashEnd = shard.HashKeyRange?.EndingHashKey ?? "0";
      const parent = shard.ParentShardId
        ? sanitizeForOutput(shard.ParentShardId)
        : "none";
      sections.push(`  ${id}: hash=[${hashStart.slice(0, 8)}..${hashEnd.slice(0, 8)}] parent=${parent}`);
    }

    if (closedShards.length > 0) {
      sections.push(`\n## Closed Shards (${closedShards.length})`);
      for (const shard of closedShards.slice(0, 10)) {
        const id = sanitizeForOutput(shard.ShardId ?? "");
        sections.push(`  ${id}: closed (merged or split)`);
      }
      if (closedShards.length > 10) {
        sections.push(`  ... and ${closedShards.length - 10} more closed shards`);
      }
    }

    // Utilization assessment
    sections.push("\n## Assessment");
    const totalShards = shards.length;
    const closedRatio = closedShards.length / totalShards;

    if (closedRatio > 0.5) {
      sections.push(`WARNING: ${(closedRatio * 100).toFixed(0)}% of shards are closed. Recent resharding activity detected.`);
    }

    if (mode === "PROVISIONED") {
      if (openShardCount <= 1) {
        sections.push("WARNING: Only 1 open shard. Throughput limited to 1MB/s write, 2MB/s read.");
      } else if (openShardCount >= 500) {
        sections.push(`WARNING: High shard count (${openShardCount}). Consider ON_DEMAND mode to avoid manual scaling.`);
      } else {
        sections.push(`Throughput capacity: ~${openShardCount}MB/s write, ~${openShardCount * 2}MB/s read`);
      }
    } else {
      sections.push("ON_DEMAND mode: auto-scaling enabled, no manual shard management needed.");
    }
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

  return {
    content: trimmed,
    hints: [
      "Use tl_kinesis_stream_health for overall stream health",
      "Use tl_kinesis_consumer_status to check consumer lag per shard",
      ...(mode === "PROVISIONED" ? ["Consider UpdateShardCount to scale throughput"] : []),
    ],
    pagination,
  };
};
