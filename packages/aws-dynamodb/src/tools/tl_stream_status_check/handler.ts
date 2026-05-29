import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DynamoDBProvider } from "../../adapter/client.js";
import type { StreamStatusCheckParams } from "./schema.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import {
  ListTablesCommand,
  DescribeTableCommand,
} from "@aws-sdk/client-dynamodb";

export const streamStatusCheckHandler = async (
  rawParams: StreamStatusCheckParams,
  ctx: ToolContext<DynamoDBProvider>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as StreamStatusCheckParams;

  let tableNames: string[];
  if (params.table_name) {
    tableNames = [params.table_name];
  } else {
    const listResp = await ctx.provider.dynamodb.send(new ListTablesCommand({ Limit: 100 }));
    tableNames = listResp.TableNames ?? [];
  }

  if (tableNames.length === 0) {
    throw noDataError("tables", "DynamoDB account");
  }

  const describes = await Promise.allSettled(
    tableNames.map((name) => ctx.provider.dynamodb.send(new DescribeTableCommand({ TableName: name }))),
  );

  const headers = ["Table", "StreamEnabled", "ViewType", "StreamARN"];
  const rows: Record<string, string>[] = [];
  let enabledCount = 0;

  for (let i = 0; i < tableNames.length; i++) {
    const r = describes[i];
    if (r?.status === "fulfilled") {
      const t = r.value.Table;
      const enabled = t?.StreamSpecification?.StreamEnabled ?? false;
      if (enabled) enabledCount++;
      rows.push({
        Table: sanitizeForOutput(t?.TableName ?? tableNames[i] ?? ""),
        StreamEnabled: enabled ? "YES" : "NO",
        ViewType: enabled ? sanitizeForOutput(t?.StreamSpecification?.StreamViewType ?? "N/A") : "N/A",
        StreamARN: enabled ? sanitizeForOutput(t?.LatestStreamArn ?? "N/A") : "N/A",
      });
    }
  }

  const sections: string[] = [];
  sections.push(`## DynamoDB Streams Status (${rows.length} tables)`);
  sections.push(`Streams Enabled: ${enabledCount}/${rows.length}`);
  sections.push("");
  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, rows.length, rows.length, 0);

  const hints: string[] = [
    "Use tl_kinesis_destination_check for Kinesis stream destination details",
    "Use tl_table_health_snapshot for full table health details",
  ];

  return { content: trimmed, hints, pagination };
};
