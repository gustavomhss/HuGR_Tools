import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DynamoDBClient } from "../../adapter/client.js";
import type { TableListOverviewParams } from "./schema.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";
import {
  ListTablesCommand,
  DescribeTableCommand,
} from "@aws-sdk/client-dynamodb";

export const tableListOverviewHandler = async (
  rawParams: TableListOverviewParams,
  ctx: ToolContext<DynamoDBClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as TableListOverviewParams;
  const maxResults = params.limit ?? getMaxResults("detailed");

  const listResp = await ctx.provider.send(new ListTablesCommand({ Limit: Math.min(maxResults, 100) }));
  const tableNames = listResp.TableNames ?? [];

  if (tableNames.length === 0) {
    throw noDataError("tables", "DynamoDB account");
  }

  const describes = await Promise.allSettled(
    tableNames.map((name) => ctx.provider.send(new DescribeTableCommand({ TableName: name }))),
  );

  const headers = ["Table", "Status", "Items", "Size", "BillingMode", "Class"];
  const rows: Record<string, string>[] = [];

  for (let i = 0; i < tableNames.length; i++) {
    const r = describes[i];
    if (r?.status === "fulfilled") {
      const t = r.value.Table;
      rows.push({
        Table: sanitizeForOutput(t?.TableName ?? tableNames[i] ?? ""),
        Status: sanitizeForOutput(t?.TableStatus ?? "unknown"),
        Items: String(t?.ItemCount ?? 0),
        Size: `${((t?.TableSizeBytes ?? 0) / 1024).toFixed(1)}KB`,
        BillingMode: sanitizeForOutput(t?.BillingModeSummary?.BillingMode ?? "PROVISIONED"),
        Class: sanitizeForOutput(t?.TableClassSummary?.TableClass ?? "STANDARD"),
      });
    } else {
      rows.push({
        Table: sanitizeForOutput(tableNames[i] ?? ""),
        Status: "ERROR",
        Items: "N/A",
        Size: "N/A",
        BillingMode: "N/A",
        Class: "N/A",
      });
    }
  }

  const content = `## DynamoDB Tables (${rows.length})\n\n${formatCSV(headers, rows)}`;
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, tableNames.length, rows.length, 0);

  const hints: string[] = [
    "Use tl_table_health_snapshot for detailed info on a specific table",
    "Use tl_table_cost_optimizer for cost optimization recommendations",
  ];

  return { content: trimmed, hints, pagination };
};
