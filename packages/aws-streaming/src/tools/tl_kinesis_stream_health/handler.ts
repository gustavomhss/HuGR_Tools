import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsStreamingProvider } from "../../adapter/client.js";
import type { KinesisStreamHealthParams } from "./schema.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import {
  ListStreamsCommand,
  DescribeStreamSummaryCommand,
  ListStreamConsumersCommand,
} from "@aws-sdk/client-kinesis";

export const kinesisStreamHealthHandler = async (
  rawParams: KinesisStreamHealthParams,
  ctx: ToolContext<AwsStreamingProvider>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as KinesisStreamHealthParams;

  if (params.stream_name) {
    // Single stream detailed health
    const [summaryResp, consumersResp] = await Promise.allSettled([
      ctx.provider.kinesis.send(new DescribeStreamSummaryCommand({ StreamName: params.stream_name })),
      ctx.provider.kinesis.send(new ListStreamConsumersCommand({ StreamARN: undefined })),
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
    const status = sanitizeForOutput(desc.StreamStatus ?? "unknown");
    const shardCount = desc.OpenShardCount ?? 0;
    const retention = desc.RetentionPeriodHours ?? 24;
    const encryption = sanitizeForOutput(desc.EncryptionType ?? "NONE");
    const mode = sanitizeForOutput(desc.StreamModeDetails?.StreamMode ?? "PROVISIONED");
    const arn = sanitizeForOutput(desc.StreamARN ?? "");
    const created = sanitizeForOutput(desc.StreamCreationTimestamp?.toISOString() ?? "unknown");
    const consumerCount = desc.ConsumerCount ?? 0;
    const enhanced = desc.EnhancedMonitoring ?? [];
    const hasEnhancedMonitoring = enhanced.some(
      (m) => m.ShardLevelMetrics && m.ShardLevelMetrics.length > 0,
    );

    const sections: string[] = [];
    sections.push(`## Kinesis Stream: ${safeName}`);
    sections.push(`Status: ${status} | Mode: ${mode}`);
    sections.push(`Shards: ${shardCount} open | Retention: ${retention}h`);
    sections.push(`Encryption: ${encryption}`);
    sections.push(`Consumers: ${consumerCount} (enhanced fan-out)`);
    sections.push(`Created: ${created}`);
    sections.push(`ARN: ${arn}`);

    // Enhanced monitoring
    sections.push("");
    sections.push("## Monitoring");
    if (hasEnhancedMonitoring) {
      const metrics = enhanced
        .flatMap((m) => m.ShardLevelMetrics ?? [])
        .map((m) => sanitizeForOutput(m));
      sections.push(`Enhanced shard-level metrics: ${metrics.join(", ")}`);
    } else {
      sections.push("Enhanced monitoring: DISABLED (basic only)");
    }

    // Health assessment
    sections.push("");
    sections.push("## Health Assessment");
    const risks: string[] = [];
    if (status !== "ACTIVE") risks.push(`Stream status is ${status} (not ACTIVE)`);
    if (encryption === "NONE") risks.push("Encryption is NONE (data at rest unencrypted)");
    if (retention <= 24) risks.push("Retention is only 24h (minimum). Consider extending for replay.");
    if (!hasEnhancedMonitoring) risks.push("No enhanced shard-level monitoring enabled");
    if (mode === "PROVISIONED" && shardCount >= 200) risks.push(`High shard count (${shardCount}). Consider ON_DEMAND mode.`);

    if (risks.length === 0) {
      sections.push("Health: GOOD");
    } else if (risks.length <= 2) {
      sections.push("Health: WARNING");
      for (const r of risks) sections.push(`  - ${r}`);
    } else {
      sections.push("Health: CRITICAL");
      for (const r of risks) sections.push(`  - ${r}`);
    }

    const content = sections.join("\n");
    const budget = getTokenBudget("detailed");
    const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

    return {
      content: trimmed,
      hints: [
        "Use tl_kinesis_shard_utilization to inspect per-shard metrics",
        "Use tl_kinesis_consumer_status to check consumer lag",
        ...(encryption === "NONE" ? ["SECURITY: Enable server-side encryption with KMS"] : []),
      ],
      pagination,
    };
  }

  // List all streams with summary
  const listResp = await ctx.provider.kinesis.send(new ListStreamsCommand({ Limit: 100 }));
  const streamSummaries = listResp.StreamSummaries ?? [];
  const streamNames = listResp.StreamNames ?? [];

  if (streamSummaries.length === 0 && streamNames.length === 0) {
    throw noDataError("Kinesis streams", "this account/region");
  }

  const sections: string[] = [];
  const count = streamSummaries.length || streamNames.length;
  sections.push(`## Kinesis Stream Inventory (${count})`);

  if (streamSummaries.length > 0) {
    for (const s of streamSummaries) {
      const name = sanitizeForOutput(s.StreamName ?? "");
      const status = sanitizeForOutput(s.StreamStatus ?? "unknown");
      const mode = sanitizeForOutput(s.StreamModeDetails?.StreamMode ?? "PROVISIONED");
      sections.push(`  ${name}: ${status} | ${mode}`);
    }
  } else {
    for (const name of streamNames) {
      sections.push(`  ${sanitizeForOutput(name)}`);
    }
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, count, count, 0);

  return {
    content: trimmed,
    hints: ["Use tl_kinesis_stream_health with stream_name for detailed health of a specific stream"],
    pagination,
  };
};
