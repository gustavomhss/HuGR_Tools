import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DynamoDBProvider } from "../../adapter/client.js";
import type { ContributorInsightsAuditParams } from "./schema.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import {
  DescribeTableCommand,
  DescribeContributorInsightsCommand,
} from "@aws-sdk/client-dynamodb";

export const contributorInsightsAuditHandler = async (
  rawParams: ContributorInsightsAuditParams,
  ctx: ToolContext<DynamoDBProvider>,
): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "table_name");
  const params = rawParams as unknown as ContributorInsightsAuditParams;

  const tableResp = await ctx.provider.dynamodb.send(new DescribeTableCommand({ TableName: params.table_name })).catch((err: Error) => {
    if (err.name === "ResourceNotFoundException") throw noDataError(params.table_name, "DynamoDB tables");
    throw err;
  });

  const table = tableResp.Table;
  const gsis = table?.GlobalSecondaryIndexes ?? [];

  // Check contributor insights for table and all GSIs
  const targets = [
    { tableName: params.table_name, indexName: undefined as string | undefined },
    ...gsis.map((gsi) => ({ tableName: params.table_name, indexName: gsi.IndexName })),
  ];

  const results = await Promise.allSettled(
    targets.map((t) =>
      ctx.provider.dynamodb.send(new DescribeContributorInsightsCommand({
        TableName: t.tableName,
        IndexName: t.indexName,
      })),
    ),
  );

  const headers = ["Target", "Status", "FailureMessage"];
  const rows: Record<string, string>[] = [];
  let disabledCount = 0;

  for (let i = 0; i < targets.length; i++) {
    const r = results[i];
    const target = targets[i];
    const label = target?.indexName
      ? `${sanitizeForOutput(target.tableName)}/${sanitizeForOutput(target.indexName)}`
      : sanitizeForOutput(target?.tableName ?? "");

    if (r?.status === "fulfilled") {
      const status = sanitizeForOutput(r.value.ContributorInsightsStatus ?? "DISABLED");
      if (status !== "ENABLED") disabledCount++;
      rows.push({
        Target: label,
        Status: status,
        FailureMessage: sanitizeForOutput(r.value.FailureException?.ExceptionDescription ?? "none"),
      });
    } else {
      disabledCount++;
      rows.push({ Target: label, Status: "UNKNOWN", FailureMessage: "API call failed" });
    }
  }

  const sections: string[] = [];
  sections.push(`## Contributor Insights Audit: ${sanitizeForOutput(params.table_name)}`);
  sections.push(`Enabled: ${targets.length - disabledCount}/${targets.length} | Disabled: ${disabledCount}`);
  sections.push("");
  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, rows.length, rows.length, 0);

  const hints: string[] = [
    "Contributor Insights helps identify frequently accessed keys and hot partitions",
    ...(disabledCount > 0 ? ["RECOMMENDATION: Enable Contributor Insights for hot partition detection"] : []),
  ];

  return { content: trimmed, hints, pagination };
};
