import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsDataProvider } from "../../adapter/client.js";
import type { GlueCatalogAuditParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import {
  GetDatabasesCommand,
  GetTablesCommand,
} from "@aws-sdk/client-glue";

export const glueCatalogAuditHandler = async (rawParams: GlueCatalogAuditParams, ctx: ToolContext<AwsDataProvider>): Promise<ToolResult> => {
  const params = rawParams;
  const maxItems = params.limit ?? 50;

  const sections: string[] = [];

  if (params.database_name) {
    // Show tables in a specific database
    const tablesResp = await ctx.provider.glue.send(
      new GetTablesCommand({ DatabaseName: params.database_name, MaxResults: Math.min(maxItems, 100) }),
    );
    const tables = tablesResp.TableList ?? [];

    if (tables.length === 0) {
      throw noDataError("tables", `database=${params.database_name}`);
    }

    // Format distribution
    const formatCounts: Record<string, number> = {};
    const typeCounts: Record<string, number> = {};
    for (const t of tables) {
      const fmt = t.StorageDescriptor?.InputFormat?.split(".").pop() ?? "unknown";
      formatCounts[fmt] = (formatCounts[fmt] ?? 0) + 1;
      const tType = t.TableType ?? "unknown";
      typeCounts[tType] = (typeCounts[tType] ?? 0) + 1;
    }

    sections.push(`## Tables in ${sanitizeForOutput(params.database_name)} (${tables.length})`);
    sections.push("");

    sections.push("Storage Format Distribution:");
    for (const [fmt, count] of Object.entries(formatCounts).sort((a, b) => b[1] - a[1])) {
      sections.push(`  ${fmt}: ${count}`);
    }
    sections.push("");

    const maxResults = getMaxResults("concise");
    const shown = tables.slice(0, maxResults);

    const headers = ["Name", "Type", "Columns", "Format", "Location", "UpdateTime"];
    const rows = shown.map(t => {
      const cols = (t.StorageDescriptor?.Columns?.length ?? 0) + (t.PartitionKeys?.length ?? 0);
      const fmt = t.StorageDescriptor?.InputFormat?.split(".").pop() ?? "unknown";
      const loc = t.StorageDescriptor?.Location ?? "N/A";
      const shortLoc = loc.length > 60 ? loc.slice(0, 57) + "..." : loc;

      return {
        Name: sanitizeForOutput(t.Name ?? ""),
        Type: sanitizeForOutput(t.TableType ?? "N/A"),
        Columns: String(cols),
        Format: sanitizeForOutput(fmt),
        Location: sanitizeForOutput(shortLoc),
        UpdateTime: sanitizeForOutput(t.UpdateTime?.toISOString?.() ?? "N/A").slice(0, 10),
      };
    });

    sections.push(formatCSV(headers, rows));

    const content = sections.join("\n");
    const budget = getTokenBudget("detailed");
    const { content: trimmed, pagination } = enforceTokenBudget(content, budget, tables.length, shown.length, 0);

    const hints: string[] = [
      "Use tl_glue_crawler_status to check crawlers populating this database",
      "Use tl_athena_query_performance to see query patterns on these tables",
      `Database has ${tables.length} tables across ${Object.keys(formatCounts).length} storage formats`,
    ];

    return { content: trimmed, hints, pagination };
  }

  // List all databases
  const dbResp = await ctx.provider.glue.send(new GetDatabasesCommand({ MaxResults: Math.min(maxItems, 100) }));
  const databases = dbResp.DatabaseList ?? [];

  if (databases.length === 0) {
    throw noDataError("Glue databases", "this account/region");
  }

  // Fetch table counts per database (best-effort, parallel)
  const tableCountPromises = databases.map(db =>
    ctx.provider.glue.send(new GetTablesCommand({ DatabaseName: db.Name!, MaxResults: 1 }))
      .then(r => (r.TableList ?? []).length > 0 ? "has_tables" : "empty")
      .catch(() => "unknown"),
  );
  const tableCounts = await Promise.all(tableCountPromises);

  sections.push(`## Glue Data Catalog (${databases.length} databases)`);
  sections.push("");

  const maxResults = getMaxResults("concise");
  const shown = databases.slice(0, maxResults);

  const headers = ["Name", "LocationURI", "HasTables", "CreateTime", "Description"];
  const rows = shown.map((db, i) => ({
    Name: sanitizeForOutput(db.Name ?? ""),
    LocationURI: sanitizeForOutput((db.LocationUri ?? "N/A").slice(0, 50)),
    HasTables: tableCounts[i] ?? "unknown",
    CreateTime: sanitizeForOutput(db.CreateTime?.toISOString?.() ?? "N/A").slice(0, 10),
    Description: sanitizeForOutput((db.Description ?? "").slice(0, 40)),
  }));

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, databases.length, shown.length, 0);

  const hints: string[] = [
    "Use tl_glue_catalog_audit with database_name to inspect tables in a specific database",
    "Use tl_glue_crawler_status to check crawlers populating the catalog",
    "Use tl_athena_data_catalog to see Athena-specific catalog configuration",
  ];

  return { content: trimmed, hints, pagination };
};
