import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DynamoDBProvider } from "../../adapter/client.js";
import type { TableHealthSnapshotParams } from "./schema.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import {
  DescribeTableCommand,
  DescribeTimeToLiveCommand,
  DescribeContinuousBackupsCommand,
  ListTagsOfResourceCommand,
} from "@aws-sdk/client-dynamodb";

export const tableHealthSnapshotHandler = async (
  rawParams: TableHealthSnapshotParams,
  ctx: ToolContext<DynamoDBProvider>,
): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "table_name");
  const params = rawParams as unknown as TableHealthSnapshotParams;

  const tableName = params.table_name;

  const [rTable, rTtl, rBackup, rTags] = await Promise.allSettled([
    ctx.provider.dynamodb.send(new DescribeTableCommand({ TableName: tableName })),
    ctx.provider.dynamodb.send(new DescribeTimeToLiveCommand({ TableName: tableName })),
    ctx.provider.dynamodb.send(new DescribeContinuousBackupsCommand({ TableName: tableName })),
    ctx.provider.dynamodb.send(new ListTagsOfResourceCommand({ ResourceArn: tableName })),
  ]);

  if (rTable.status === "rejected") {
    const err = rTable.reason as Error;
    if (err.name === "ResourceNotFoundException") {
      throw noDataError(tableName, "DynamoDB tables");
    }
    throw err;
  }

  const table = rTable.value.Table;
  const ttl = rTtl.status === "fulfilled" ? rTtl.value.TimeToLiveDescription : null;
  const backup = rBackup.status === "fulfilled" ? rBackup.value.ContinuousBackupsDescription : null;
  const tags = rTags.status === "fulfilled" ? rTags.value.Tags : null;

  const safeName = sanitizeForOutput(table?.TableName ?? tableName);
  const status = sanitizeForOutput(table?.TableStatus ?? "unknown");
  const itemCount = table?.ItemCount ?? 0;
  const sizeBytes = table?.TableSizeBytes ?? 0;
  const billing = sanitizeForOutput(table?.BillingModeSummary?.BillingMode ?? "PROVISIONED");
  const tableClass = sanitizeForOutput(table?.TableClassSummary?.TableClass ?? "STANDARD");
  const gsis = table?.GlobalSecondaryIndexes ?? [];
  const lsis = table?.LocalSecondaryIndexes ?? [];
  const streamEnabled = !!(table?.StreamSpecification?.StreamEnabled);
  const keySchema = table?.KeySchema ?? [];

  const sections: string[] = [];

  sections.push(`## Table: ${safeName}`);
  sections.push(`Status: ${status} | Items: ${itemCount.toLocaleString()} | Size: ${(sizeBytes / 1024).toFixed(1)}KB`);
  sections.push(`Billing: ${billing} | Class: ${tableClass}`);

  // Key schema
  sections.push("");
  sections.push("## Key Schema");
  for (const key of keySchema) {
    sections.push(`  ${sanitizeForOutput(key.AttributeName ?? "")}: ${sanitizeForOutput(key.KeyType ?? "")}`);
  }

  // Provisioned throughput
  if (billing === "PROVISIONED" && table?.ProvisionedThroughput) {
    sections.push("");
    sections.push("## Provisioned Throughput");
    sections.push(`  Read: ${table.ProvisionedThroughput.ReadCapacityUnits} RCU | Write: ${table.ProvisionedThroughput.WriteCapacityUnits} WCU`);
  }

  // GSIs
  if (gsis.length > 0) {
    sections.push("");
    sections.push(`## Global Secondary Indexes (${gsis.length})`);
    for (const gsi of gsis) {
      const gsiStatus = sanitizeForOutput(gsi.IndexStatus ?? "unknown");
      const gsiItems = gsi.ItemCount ?? 0;
      sections.push(`  ${sanitizeForOutput(gsi.IndexName ?? "")}: ${gsiStatus} | Items: ${gsiItems}`);
    }
  }

  // LSIs
  if (lsis.length > 0) {
    sections.push("");
    sections.push(`## Local Secondary Indexes (${lsis.length})`);
    for (const lsi of lsis) {
      sections.push(`  ${sanitizeForOutput(lsi.IndexName ?? "")}: Items: ${lsi.ItemCount ?? 0}`);
    }
  }

  // Stream
  sections.push("");
  sections.push("## Stream");
  sections.push(`Enabled: ${streamEnabled}${streamEnabled ? ` | Type: ${sanitizeForOutput(table?.StreamSpecification?.StreamViewType ?? "")}` : ""}`);

  // TTL
  sections.push("");
  sections.push("## TTL");
  const ttlStatus = sanitizeForOutput(ttl?.TimeToLiveStatus ?? "DISABLED");
  const ttlAttr = sanitizeForOutput(ttl?.AttributeName ?? "N/A");
  sections.push(`Status: ${ttlStatus}${ttlStatus === "ENABLED" ? ` | Attribute: ${ttlAttr}` : ""}`);

  // Backup
  sections.push("");
  sections.push("## Continuous Backups");
  const pitrStatus = sanitizeForOutput(backup?.PointInTimeRecoveryDescription?.PointInTimeRecoveryStatus ?? "DISABLED");
  sections.push(`PITR: ${pitrStatus}`);

  // Tags
  if (tags && tags.length > 0) {
    sections.push("");
    sections.push(`## Tags (${tags.length})`);
    for (const tag of tags.slice(0, 10)) {
      sections.push(`  ${sanitizeForOutput(tag.Key ?? "")}: ${sanitizeForOutput(tag.Value ?? "")}`);
    }
  }

  // Health assessment
  sections.push("");
  sections.push("## Health Assessment");
  const risks: string[] = [];
  if (pitrStatus !== "ENABLED") risks.push("Point-in-time recovery is disabled");
  if (ttlStatus !== "ENABLED" && itemCount > 100000) risks.push("No TTL on large table (potential unbounded growth)");
  if (gsis.length > 5) risks.push(`${gsis.length} GSIs (high index maintenance cost)`);
  if (!tags || tags.length === 0) risks.push("No tags (governance risk)");

  if (risks.length === 0) {
    sections.push("Health: GOOD");
  } else if (risks.length <= 2) {
    sections.push("Health: FAIR");
    for (const r of risks) sections.push(`  - ${r}`);
  } else {
    sections.push("Health: NEEDS ATTENTION");
    for (const r of risks) sections.push(`  - ${r}`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

  const hints: string[] = [
    "Use tl_table_schema_inspector for detailed schema and index analysis",
    "Use tl_backup_compliance_check for backup policy review",
    ...(pitrStatus !== "ENABLED" ? ["RECOMMENDATION: Enable point-in-time recovery for data protection"] : []),
  ];

  return { content: trimmed, hints, pagination };
};
