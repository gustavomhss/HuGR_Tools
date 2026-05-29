import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DynamoDBProvider } from "../../adapter/client.js";
import type { GlobalTableTopologyParams } from "./schema.js";
import { noDataError, validateRequiredString } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import {
  ListGlobalTablesCommand,
  DescribeGlobalTableCommand,
} from "@aws-sdk/client-dynamodb";

export const globalTableTopologyHandler = async (
  rawParams: GlobalTableTopologyParams,
  ctx: ToolContext<DynamoDBProvider>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as GlobalTableTopologyParams;

  if (params.table_name) {
    const resp = await ctx.provider.dynamodb.send(new DescribeGlobalTableCommand({ GlobalTableName: params.table_name })).catch((err: Error) => {
      if (err.name === "GlobalTableNotFoundException" || err.name === "ResourceNotFoundException") {
        throw noDataError(params.table_name!, "DynamoDB global tables");
      }
      throw err;
    });

    const gt = resp.GlobalTableDescription;
    const regions = (gt?.ReplicationGroup ?? []).map((r) => sanitizeForOutput(r.RegionName ?? "unknown"));
    const status = sanitizeForOutput(gt?.GlobalTableStatus ?? "unknown");

    const sections: string[] = [];
    sections.push(`## Global Table: ${sanitizeForOutput(gt?.GlobalTableName ?? params.table_name)}`);
    sections.push(`Status: ${status}`);
    sections.push(`Regions: ${regions.join(", ")}`);
    sections.push("");
    sections.push("## Replication Details");
    for (const rep of gt?.ReplicationGroup ?? []) {
      sections.push(`  ${sanitizeForOutput(rep.RegionName ?? "")}: Status=${sanitizeForOutput(rep.ReplicaStatus ?? "unknown")}`);
    }

    const content = sections.join("\n");
    const budget = getTokenBudget("detailed");
    const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

    return {
      content: trimmed,
      hints: ["Use tl_table_health_snapshot for per-region table details"],
      pagination,
    };
  }

  const listResp = await ctx.provider.dynamodb.send(new ListGlobalTablesCommand({}));
  const globalTables = listResp.GlobalTables ?? [];

  if (globalTables.length === 0) {
    throw noDataError("global tables", "DynamoDB account");
  }

  const headers = ["GlobalTable", "Regions"];
  const rows: Record<string, string>[] = [];

  for (const gt of globalTables) {
    rows.push({
      GlobalTable: sanitizeForOutput(gt.GlobalTableName ?? ""),
      Regions: (gt.ReplicationGroup ?? []).map((r) => sanitizeForOutput(r.RegionName ?? "")).join(", "),
    });
  }

  const content = `## Global Tables (${rows.length})\n\n${formatCSV(headers, rows)}`;
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, rows.length, rows.length, 0);

  return {
    content: trimmed,
    hints: ["Use tl_global_table_topology with table_name for replication details"],
    pagination,
  };
};
