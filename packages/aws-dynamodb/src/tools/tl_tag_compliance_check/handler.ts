import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DynamoDBProvider } from "../../adapter/client.js";
import type { TagComplianceCheckParams } from "./schema.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import {
  ListTablesCommand,
  DescribeTableCommand,
  ListTagsOfResourceCommand,
} from "@aws-sdk/client-dynamodb";

export const tagComplianceCheckHandler = async (
  rawParams: TagComplianceCheckParams,
  ctx: ToolContext<DynamoDBProvider>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as TagComplianceCheckParams;
  const requiredTags = params.required_tags ?? ["env", "team"];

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

  // First describe tables to get ARNs, then list tags
  const describes = await Promise.allSettled(
    tableNames.map((name) => ctx.provider.dynamodb.send(new DescribeTableCommand({ TableName: name }))),
  );

  const tagResults = await Promise.allSettled(
    describes.map((r) => {
      if (r.status === "fulfilled" && r.value.Table?.TableArn) {
        return ctx.provider.dynamodb.send(new ListTagsOfResourceCommand({ ResourceArn: r.value.Table.TableArn }));
      }
      return Promise.resolve({ Tags: [] as Array<{ Key?: string; Value?: string }> });
    }),
  );

  const headers = ["Table", "Tags", "MissingRequired", "Compliant"];
  const rows: Record<string, string>[] = [];
  let nonCompliant = 0;

  for (let i = 0; i < tableNames.length; i++) {
    const tagR = tagResults[i];
    const tags = tagR?.status === "fulfilled" ? (tagR.value.Tags ?? []) : [];
    const tagKeys = tags.map((t) => t.Key ?? "");
    const missing = requiredTags.filter((req) => !tagKeys.includes(req));
    const compliant = missing.length === 0;
    if (!compliant) nonCompliant++;

    rows.push({
      Table: sanitizeForOutput(tableNames[i] ?? ""),
      Tags: String(tags.length),
      MissingRequired: missing.length > 0 ? missing.join(", ") : "none",
      Compliant: compliant ? "YES" : "NO",
    });
  }

  const sections: string[] = [];
  sections.push(`## Tag Compliance Check (${rows.length} tables)`);
  sections.push(`Required tags: ${requiredTags.join(", ")}`);
  sections.push(`Compliant: ${rows.length - nonCompliant}/${rows.length} | Non-compliant: ${nonCompliant}`);
  sections.push("");
  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, rows.length, rows.length, 0);

  const hints: string[] = [
    "Use tl_table_health_snapshot for full table details",
    ...(nonCompliant > 0 ? [`WARNING: ${nonCompliant} tables missing required tags — add tags for cost allocation and governance`] : []),
  ];

  return { content: trimmed, hints, pagination };
};
