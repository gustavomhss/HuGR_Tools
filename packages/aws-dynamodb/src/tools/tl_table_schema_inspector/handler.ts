import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DynamoDBProvider } from "../../adapter/client.js";
import type { TableSchemaInspectorParams } from "./schema.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { DescribeTableCommand } from "@aws-sdk/client-dynamodb";

export const tableSchemaInspectorHandler = async (
  rawParams: TableSchemaInspectorParams,
  ctx: ToolContext<DynamoDBProvider>,
): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "table_name");
  const params = rawParams as unknown as TableSchemaInspectorParams;

  const resp = await ctx.provider.dynamodb.send(new DescribeTableCommand({ TableName: params.table_name })).catch((err: Error) => {
    if (err.name === "ResourceNotFoundException") throw noDataError(params.table_name, "DynamoDB tables");
    throw err;
  });

  const table = resp.Table;
  const sections: string[] = [];

  sections.push(`## Schema: ${sanitizeForOutput(table?.TableName ?? params.table_name)}`);

  // Attribute definitions
  const attrs = table?.AttributeDefinitions ?? [];
  sections.push("");
  sections.push("## Attribute Definitions");
  for (const attr of attrs) {
    sections.push(`  ${sanitizeForOutput(attr.AttributeName ?? "")}: ${sanitizeForOutput(attr.AttributeType ?? "")}`);
  }

  // Key schema
  const keys = table?.KeySchema ?? [];
  sections.push("");
  sections.push("## Key Schema");
  for (const key of keys) {
    sections.push(`  ${sanitizeForOutput(key.AttributeName ?? "")}: ${sanitizeForOutput(key.KeyType ?? "")}`);
  }

  // GSIs
  const gsis = table?.GlobalSecondaryIndexes ?? [];
  if (gsis.length > 0) {
    sections.push("");
    sections.push(`## Global Secondary Indexes (${gsis.length})`);
    for (const gsi of gsis) {
      const gsiKeys = (gsi.KeySchema ?? []).map((k) => `${sanitizeForOutput(k.AttributeName ?? "")}(${sanitizeForOutput(k.KeyType ?? "")})`).join(", ");
      const proj = sanitizeForOutput(gsi.Projection?.ProjectionType ?? "ALL");
      sections.push(`  ${sanitizeForOutput(gsi.IndexName ?? "")}: [${gsiKeys}] | Projection: ${proj} | Status: ${sanitizeForOutput(gsi.IndexStatus ?? "")}`);
    }
  }

  // LSIs
  const lsis = table?.LocalSecondaryIndexes ?? [];
  if (lsis.length > 0) {
    sections.push("");
    sections.push(`## Local Secondary Indexes (${lsis.length})`);
    for (const lsi of lsis) {
      const lsiKeys = (lsi.KeySchema ?? []).map((k) => `${sanitizeForOutput(k.AttributeName ?? "")}(${sanitizeForOutput(k.KeyType ?? "")})`).join(", ");
      const proj = sanitizeForOutput(lsi.Projection?.ProjectionType ?? "ALL");
      sections.push(`  ${sanitizeForOutput(lsi.IndexName ?? "")}: [${lsiKeys}] | Projection: ${proj}`);
    }
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

  const hints: string[] = [
    "Use tl_table_health_snapshot for operational health details",
    "Use tl_capacity_utilization_audit to check if provisioned capacity matches usage",
  ];

  return { content: trimmed, hints, pagination };
};
