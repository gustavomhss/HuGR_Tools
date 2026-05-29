import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DynamoDBProvider } from "../../adapter/client.js";
import type { CapacityUtilizationAuditParams } from "./schema.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import {
  ListTablesCommand,
  DescribeTableCommand,
} from "@aws-sdk/client-dynamodb";

export const capacityUtilizationAuditHandler = async (
  rawParams: CapacityUtilizationAuditParams,
  ctx: ToolContext<DynamoDBProvider>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as CapacityUtilizationAuditParams;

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

  const headers = ["Table", "BillingMode", "ReadCU", "WriteCU", "GSIs", "GSI_ReadCU", "GSI_WriteCU", "Recommendation"];
  const rows: Record<string, string>[] = [];

  for (let i = 0; i < tableNames.length; i++) {
    const r = describes[i];
    if (r?.status === "fulfilled") {
      const t = r.value.Table;
      const billing = t?.BillingModeSummary?.BillingMode ?? "PROVISIONED";
      const rcu = t?.ProvisionedThroughput?.ReadCapacityUnits ?? 0;
      const wcu = t?.ProvisionedThroughput?.WriteCapacityUnits ?? 0;
      const gsis = t?.GlobalSecondaryIndexes ?? [];

      let gsiRcu = 0;
      let gsiWcu = 0;
      for (const gsi of gsis) {
        gsiRcu += gsi.ProvisionedThroughput?.ReadCapacityUnits ?? 0;
        gsiWcu += gsi.ProvisionedThroughput?.WriteCapacityUnits ?? 0;
      }

      let rec = "OK";
      if (billing === "PROVISIONED" && rcu <= 5 && wcu <= 5) {
        rec = "Consider PAY_PER_REQUEST";
      } else if (billing === "PROVISIONED" && gsiRcu > rcu * 2) {
        rec = "GSI capacity exceeds table — review index usage";
      }

      rows.push({
        Table: sanitizeForOutput(t?.TableName ?? tableNames[i] ?? ""),
        BillingMode: sanitizeForOutput(billing),
        ReadCU: String(rcu),
        WriteCU: String(wcu),
        GSIs: String(gsis.length),
        GSI_ReadCU: String(gsiRcu),
        GSI_WriteCU: String(gsiWcu),
        Recommendation: rec,
      });
    }
  }

  const sections: string[] = [];
  sections.push(`## Capacity Utilization Audit (${rows.length} tables)`);
  sections.push("");
  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, rows.length, rows.length, 0);

  const hints: string[] = [
    "Use tl_table_cost_optimizer for detailed cost optimization recommendations",
    "Use tl_table_scaling_review for auto-scaling configuration review",
  ];

  return { content: trimmed, hints, pagination };
};
