import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DynamoDBProvider } from "../../adapter/client.js";
import type { TableScalingReviewParams } from "./schema.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { DescribeTableCommand } from "@aws-sdk/client-dynamodb";

export const tableScalingReviewHandler = async (
  rawParams: TableScalingReviewParams,
  ctx: ToolContext<DynamoDBProvider>,
): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "table_name");
  const params = rawParams as unknown as TableScalingReviewParams;

  const resp = await ctx.provider.dynamodb.send(new DescribeTableCommand({ TableName: params.table_name })).catch((err: Error) => {
    if (err.name === "ResourceNotFoundException") throw noDataError(params.table_name, "DynamoDB tables");
    throw err;
  });

  const table = resp.Table;
  const billing = table?.BillingModeSummary?.BillingMode ?? "PROVISIONED";
  const rcu = table?.ProvisionedThroughput?.ReadCapacityUnits ?? 0;
  const wcu = table?.ProvisionedThroughput?.WriteCapacityUnits ?? 0;
  const gsis = table?.GlobalSecondaryIndexes ?? [];

  const sections: string[] = [];
  sections.push(`## Scaling Review: ${sanitizeForOutput(table?.TableName ?? params.table_name)}`);
  sections.push(`Billing: ${sanitizeForOutput(billing)}`);

  if (billing === "PAY_PER_REQUEST") {
    sections.push("");
    sections.push("## On-Demand Mode");
    sections.push("Table uses on-demand billing — auto-scales automatically.");
    sections.push("No capacity planning required.");
  } else {
    sections.push("");
    sections.push("## Provisioned Capacity");
    sections.push(`Table: Read=${rcu} RCU | Write=${wcu} WCU`);

    if (gsis.length > 0) {
      sections.push("");
      sections.push("## GSI Capacity");
      for (const gsi of gsis) {
        const gr = gsi.ProvisionedThroughput?.ReadCapacityUnits ?? 0;
        const gw = gsi.ProvisionedThroughput?.WriteCapacityUnits ?? 0;
        sections.push(`  ${sanitizeForOutput(gsi.IndexName ?? "")}: Read=${gr} RCU | Write=${gw} WCU`);
      }
    }

    sections.push("");
    sections.push("## Scaling Recommendations");
    const recs: string[] = [];
    if (rcu < 5 && wcu < 5) recs.push("Very low provisioned capacity — consider on-demand billing");
    if (rcu > 1000 || wcu > 1000) recs.push("High provisioned capacity — ensure auto-scaling is configured");
    if (recs.length === 0) recs.push("Provisioned capacity appears reasonable — verify with CloudWatch metrics");
    for (const rec of recs) sections.push(`  - ${rec}`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

  const hints: string[] = [
    "Use tl_capacity_utilization_audit for cross-table capacity comparison",
    "Use tl_table_cost_optimizer for cost impact analysis",
  ];

  return { content: trimmed, hints, pagination };
};
