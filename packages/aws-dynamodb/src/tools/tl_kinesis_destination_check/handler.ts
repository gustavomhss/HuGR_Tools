import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DynamoDBProvider } from "../../adapter/client.js";
import type { KinesisDestinationCheckParams } from "./schema.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import {
  DescribeTableCommand,
  DescribeKinesisStreamingDestinationCommand,
} from "@aws-sdk/client-dynamodb";

export const kinesisDestinationCheckHandler = async (
  rawParams: KinesisDestinationCheckParams,
  ctx: ToolContext<DynamoDBProvider>,
): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "table_name");
  const params = rawParams as unknown as KinesisDestinationCheckParams;

  const [rTable, rKinesis] = await Promise.allSettled([
    ctx.provider.dynamodb.send(new DescribeTableCommand({ TableName: params.table_name })),
    ctx.provider.dynamodb.send(new DescribeKinesisStreamingDestinationCommand({ TableName: params.table_name })),
  ]);

  if (rTable.status === "rejected") {
    const err = rTable.reason as Error;
    if (err.name === "ResourceNotFoundException") throw noDataError(params.table_name, "DynamoDB tables");
    throw err;
  }

  const kinesis = rKinesis.status === "fulfilled" ? rKinesis.value : null;
  const destinations = kinesis?.KinesisDataStreamDestinations ?? [];

  const sections: string[] = [];
  sections.push(`## Kinesis Destinations: ${sanitizeForOutput(params.table_name)}`);

  if (destinations.length === 0) {
    sections.push("");
    sections.push("No Kinesis Data Streams destinations configured.");
    sections.push("DynamoDB Streams or Kinesis streaming not enabled for this table.");
  } else {
    sections.push(`Destinations: ${destinations.length}`);
    sections.push("");
    for (const dest of destinations) {
      sections.push(`### ${sanitizeForOutput(dest.StreamArn ?? "unknown")}`);
      sections.push(`  Status: ${sanitizeForOutput(dest.DestinationStatus ?? "unknown")}`);
      if (dest.DestinationStatusDescription) {
        sections.push(`  Description: ${sanitizeForOutput(dest.DestinationStatusDescription)}`);
      }
    }
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

  const hints: string[] = [
    "Use tl_stream_status_check to verify DynamoDB Streams are enabled",
    "Use tl_table_health_snapshot for overall table health",
  ];

  return { content: trimmed, hints, pagination };
};
