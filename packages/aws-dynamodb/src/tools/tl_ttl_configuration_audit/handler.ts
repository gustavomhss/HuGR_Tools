import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DynamoDBProvider } from "../../adapter/client.js";
import type { TtlConfigurationAuditParams } from "./schema.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import {
  ListTablesCommand,
  DescribeTableCommand,
  DescribeTimeToLiveCommand,
} from "@aws-sdk/client-dynamodb";

export const ttlConfigurationAuditHandler = async (
  rawParams: TtlConfigurationAuditParams,
  ctx: ToolContext<DynamoDBProvider>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as TtlConfigurationAuditParams;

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

  const results = await Promise.allSettled(
    tableNames.map(async (name) => {
      const [tbl, ttl] = await Promise.all([
        ctx.provider.dynamodb.send(new DescribeTableCommand({ TableName: name })),
        ctx.provider.dynamodb.send(new DescribeTimeToLiveCommand({ TableName: name })),
      ]);
      return { name, table: tbl.Table, ttl: ttl.TimeToLiveDescription };
    }),
  );

  const headers = ["Table", "TTL_Status", "TTL_Attribute", "Items", "Risk"];
  const rows: Record<string, string>[] = [];
  let disabledCount = 0;

  for (const r of results) {
    if (r.status === "fulfilled") {
      const { name, table, ttl } = r.value;
      const ttlStatus = sanitizeForOutput(ttl?.TimeToLiveStatus ?? "DISABLED");
      const items = table?.ItemCount ?? 0;
      const isDisabled = ttlStatus !== "ENABLED";
      if (isDisabled) disabledCount++;
      rows.push({
        Table: sanitizeForOutput(name),
        TTL_Status: ttlStatus,
        TTL_Attribute: sanitizeForOutput(ttl?.AttributeName ?? "N/A"),
        Items: String(items),
        Risk: isDisabled && items > 100000 ? "HIGH" : isDisabled ? "MEDIUM" : "LOW",
      });
    }
  }

  const sections: string[] = [];
  sections.push(`## TTL Configuration Audit (${rows.length} tables)`);
  sections.push(`TTL Enabled: ${rows.length - disabledCount}/${rows.length} | Disabled: ${disabledCount}`);
  sections.push("");
  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, rows.length, rows.length, 0);

  const hints: string[] = [
    "Use tl_table_health_snapshot for full table health details",
    ...(disabledCount > 0 ? [`WARNING: ${disabledCount} tables have TTL disabled — potential unbounded data growth`] : []),
  ];

  return { content: trimmed, hints, pagination };
};
