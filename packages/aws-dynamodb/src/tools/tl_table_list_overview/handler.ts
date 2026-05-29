import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DynamoDBProvider } from "../../adapter/client.js";
import type { TableListOverviewParams } from "./schema.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";
import {
  ListTablesCommand,
  DescribeTableCommand,
} from "@aws-sdk/client-dynamodb";

function resolveMaxPages(env?: Record<string, unknown>): number {
  const raw = env?.["HUGR_MAX_PAGES"];
  if (typeof raw === "string") {
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 1 && n <= 200) return Math.floor(n);
  }
  return 10;
}

export const tableListOverviewHandler = async (
  rawParams: TableListOverviewParams,
  ctx: ToolContext<DynamoDBProvider>,
): Promise<ToolResult> => {
  const params = rawParams;

  // Paginate ListTables with hard cap of 10 pages
  const allTableNames: string[] = [];
  let lastEvaluatedTableName: string | undefined = params.cursor;
  const MAX_PAGES = resolveMaxPages(ctx.env);
  for (let page = 0; page < MAX_PAGES; page++) {
    const listResp = await ctx.provider.dynamodb.send(
      new ListTablesCommand({ Limit: 100, ExclusiveStartTableName: lastEvaluatedTableName }),
    );
    allTableNames.push(...(listResp.TableNames ?? []));
    lastEvaluatedTableName = listResp.LastEvaluatedTableName;
    if (!lastEvaluatedTableName) break;
  }
  const truncatedByPageCap = !!lastEvaluatedTableName;
  const tableNames = allTableNames;

  if (tableNames.length === 0) {
    throw noDataError("tables", "DynamoDB account");
  }

  const describes = await Promise.allSettled(
    tableNames.map((name) => ctx.provider.dynamodb.send(new DescribeTableCommand({ TableName: name }))),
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
    ...(truncatedByPageCap ? [`Result truncated — ${tableNames.length} tables processed. Pass cursor="${lastEvaluatedTableName}" to continue from this point.`] : []),
  ];

  const finalPagination = truncatedByPageCap ? { ...pagination, hasMore: true, nextCursor: lastEvaluatedTableName } : pagination;
  return { content: trimmed, hints, pagination: finalPagination };
};
