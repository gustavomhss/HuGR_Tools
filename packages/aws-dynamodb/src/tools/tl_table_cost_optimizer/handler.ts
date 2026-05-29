import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DynamoDBProvider } from "../../adapter/client.js";
import type { TableCostOptimizerParams } from "./schema.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import {
  DescribeTableCommand,
  DescribeTimeToLiveCommand,
} from "@aws-sdk/client-dynamodb";

export const tableCostOptimizerHandler = async (
  rawParams: TableCostOptimizerParams,
  ctx: ToolContext<DynamoDBProvider>,
): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "table_name");
  const params = rawParams as unknown as TableCostOptimizerParams;

  const [rTable, rTtl] = await Promise.allSettled([
    ctx.provider.dynamodb.send(new DescribeTableCommand({ TableName: params.table_name })),
    ctx.provider.dynamodb.send(new DescribeTimeToLiveCommand({ TableName: params.table_name })),
  ]);

  if (rTable.status === "rejected") {
    const err = rTable.reason as Error;
    if (err.name === "ResourceNotFoundException") throw noDataError(params.table_name, "DynamoDB tables");
    throw err;
  }

  const table = rTable.value.Table;
  const ttl = rTtl.status === "fulfilled" ? rTtl.value.TimeToLiveDescription : null;

  const billing = table?.BillingModeSummary?.BillingMode ?? "PROVISIONED";
  const rcu = table?.ProvisionedThroughput?.ReadCapacityUnits ?? 0;
  const wcu = table?.ProvisionedThroughput?.WriteCapacityUnits ?? 0;
  const gsis = table?.GlobalSecondaryIndexes ?? [];
  const itemCount = table?.ItemCount ?? 0;
  const sizeBytes = table?.TableSizeBytes ?? 0;
  const tableClass = table?.TableClassSummary?.TableClass ?? "STANDARD";
  const ttlEnabled = ttl?.TimeToLiveStatus === "ENABLED";

  const sections: string[] = [];
  sections.push(`## Cost Optimization: ${sanitizeForOutput(table?.TableName ?? params.table_name)}`);
  sections.push(`Billing: ${sanitizeForOutput(billing)} | Items: ${itemCount.toLocaleString()} | Size: ${(sizeBytes / 1024 / 1024).toFixed(2)}MB`);

  const recommendations: string[] = [];

  if (billing === "PROVISIONED" && rcu <= 10 && wcu <= 10) {
    recommendations.push("LOW USAGE: Consider switching to PAY_PER_REQUEST (on-demand) billing for variable workloads");
  }

  if (tableClass === "STANDARD" && sizeBytes > 256 * 1024 * 1024 && rcu <= 20) {
    recommendations.push("LARGE INFREQUENT: Consider STANDARD_INFREQUENT_ACCESS table class (up to 60% storage savings)");
  }

  if (!ttlEnabled && itemCount > 50000) {
    recommendations.push("NO TTL: Enable TTL to auto-delete expired items and reduce storage costs");
  }

  if (gsis.length > 3) {
    recommendations.push(`MANY GSIs (${gsis.length}): Each GSI duplicates data — review unused indexes`);
  }

  for (const gsi of gsis) {
    if (gsi.IndexStatus === "ACTIVE" && (gsi.ItemCount ?? 0) === 0) {
      recommendations.push(`EMPTY GSI: ${sanitizeForOutput(gsi.IndexName ?? "")} has 0 items — consider deletion`);
    }
  }

  sections.push("");
  sections.push("## Recommendations");
  if (recommendations.length === 0) {
    sections.push("No cost optimization issues found.");
  } else {
    for (const rec of recommendations) {
      sections.push(`  - ${rec}`);
    }
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

  const hints: string[] = [
    "Use tl_capacity_utilization_audit for throughput utilization analysis",
    "Use tl_table_scaling_review for auto-scaling configuration",
  ];

  return { content: trimmed, hints, pagination };
};
