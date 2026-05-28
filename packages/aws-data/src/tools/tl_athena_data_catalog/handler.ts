import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsDataProvider } from "../../adapter/client.js";
import type { AthenaDataCatalogParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import {
  ListDataCatalogsCommand,
  GetDataCatalogCommand,
} from "@aws-sdk/client-athena";

export const athenaDataCatalogHandler = async (rawParams: AthenaDataCatalogParams, ctx: ToolContext<AwsDataProvider>): Promise<ToolResult> => {
  const params = rawParams;
  const maxItems = params.limit ?? 50;

  const listResp = await ctx.provider.athena.send(
    new ListDataCatalogsCommand({ MaxResults: Math.min(maxItems, 50) }),
  );
  const catalogs = listResp.DataCatalogsSummary ?? [];

  if (catalogs.length === 0) {
    throw noDataError("Athena data catalogs", "this account/region");
  }

  // Fetch details per catalog (best-effort, parallel)
  const detailPromises = catalogs.map(cat =>
    ctx.provider.athena.send(new GetDataCatalogCommand({ Name: cat.CatalogName! }))
      .then(r => r.DataCatalog ?? null)
      .catch(() => null),
  );
  const details = await Promise.all(detailPromises);

  // Type distribution
  const typeCounts: Record<string, number> = {};
  for (const cat of catalogs) {
    const type = cat.Type ?? "UNKNOWN";
    typeCounts[type] = (typeCounts[type] ?? 0) + 1;
  }

  const sections: string[] = [];
  sections.push(`## Athena Data Catalogs (${catalogs.length})`);
  sections.push("");

  sections.push("Type Distribution:");
  for (const [type, count] of Object.entries(typeCounts)) {
    sections.push(`  ${type}: ${count}`);
  }
  sections.push("");

  const maxResults = getMaxResults("concise");
  const shown = catalogs.slice(0, maxResults);

  const headers = ["Name", "Type", "Status", "Description"];
  const rows = shown.map((cat, i) => {
    const detail = details[i];
    const desc = detail?.Description ?? "";
    const shortDesc = desc.length > 50 ? desc.slice(0, 47) + "..." : desc;

    return {
      Name: sanitizeForOutput(cat.CatalogName ?? ""),
      Type: sanitizeForOutput(cat.Type ?? "UNKNOWN"),
      Status: sanitizeForOutput(cat.Status ?? "UNKNOWN"),
      Description: sanitizeForOutput(shortDesc),
    };
  });

  sections.push(formatCSV(headers, rows));

  // Federated catalog info
  const federated = catalogs.filter(c => c.Type === "HIVE" || c.Type === "LAMBDA");
  if (federated.length > 0) {
    sections.push("");
    sections.push(`${federated.length} federated catalog(s) detected (HIVE/LAMBDA connectors)`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, catalogs.length, shown.length, 0);

  const hints: string[] = [
    "Use tl_glue_catalog_audit to inspect the Glue-backed catalog databases and tables",
    "Use tl_athena_workgroup_usage to see workgroup configuration",
    "Use tl_athena_query_performance to analyze query patterns",
    ...(federated.length > 0 ? ["Federated catalogs require Lambda connectors — check connector Lambda health"] : []),
  ];

  return { content: trimmed, hints, pagination };
};
