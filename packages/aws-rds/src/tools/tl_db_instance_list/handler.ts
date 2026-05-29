import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { RDSProvider } from "../../adapter/client.js";
import type { DbInstanceListParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { DescribeDBInstancesCommand, type DBInstance } from "@aws-sdk/client-rds";

function resolveMaxPages(env?: Record<string, unknown>): number {
  const raw = env?.["HUGR_MAX_PAGES"];
  if (typeof raw === "string") {
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 1 && n <= 200) return Math.floor(n);
  }
  return 10;
}

export const dbInstanceListHandler = async (
  rawParams: DbInstanceListParams,
  ctx: ToolContext<RDSProvider>,
): Promise<ToolResult> => {
  const params = rawParams;

  // Paginate DescribeDBInstances with hard cap of 10 pages
  const allInstances: DBInstance[] = [];
  let marker: string | undefined = params.cursor;
  const MAX_PAGES = resolveMaxPages(ctx.env);
  for (let page = 0; page < MAX_PAGES; page++) {
    const response = await ctx.provider.rds.send(
      new DescribeDBInstancesCommand({ MaxRecords: 100, Marker: marker }),
    );
    allInstances.push(...(response.DBInstances ?? []));
    marker = response.Marker;
    if (!marker) break;
  }
  const truncatedByPageCap = !!marker;
  let instances = allInstances;

  if (instances.length === 0) {
    throw noDataError("DB instances", "this account/region");
  }

  if (params.engine_filter) {
    instances = instances.filter(i => i.Engine === params.engine_filter);
    if (instances.length === 0) {
      throw noDataError("DB instances", `engine=${params.engine_filter}`);
    }
  }

  // Engine distribution
  const engineCounts: Record<string, number> = {};
  const classCounts: Record<string, number> = {};
  let multiAzCount = 0;
  let totalStorageGiB = 0;

  for (const i of instances) {
    const eng = i.Engine ?? "unknown";
    engineCounts[eng] = (engineCounts[eng] ?? 0) + 1;
    const cls = i.DBInstanceClass ?? "unknown";
    classCounts[cls] = (classCounts[cls] ?? 0) + 1;
    if (i.MultiAZ) multiAzCount++;
    totalStorageGiB += i.AllocatedStorage ?? 0;
  }

  const sections: string[] = [];
  sections.push(`## RDS Instances (${instances.length})`);
  sections.push("");

  // Engine distribution
  sections.push("Engine Distribution:");
  for (const [eng, count] of Object.entries(engineCounts).sort((a, b) => b[1] - a[1])) {
    sections.push(`  ${eng}: ${count}`);
  }
  sections.push("");

  // Summary
  sections.push(`Multi-AZ: ${multiAzCount}/${instances.length}`);
  sections.push(`Total Storage: ${totalStorageGiB} GiB`);
  sections.push("");

  // Instances table
  const maxResults = getMaxResults("concise");
  const shown = instances.slice(0, maxResults);

  const headers = ["Identifier", "Engine", "Version", "Class", "Status", "MultiAZ", "StorageGiB", "Endpoint"];
  const rows = shown.map(i => ({
    Identifier: sanitizeForOutput(i.DBInstanceIdentifier ?? ""),
    Engine: sanitizeForOutput(i.Engine ?? "N/A"),
    Version: sanitizeForOutput(i.EngineVersion ?? "N/A"),
    Class: sanitizeForOutput(i.DBInstanceClass ?? "N/A"),
    Status: sanitizeForOutput(i.DBInstanceStatus ?? "unknown"),
    MultiAZ: i.MultiAZ ? "yes" : "no",
    StorageGiB: `${i.AllocatedStorage ?? 0}`,
    Endpoint: sanitizeForOutput(i.Endpoint?.Address ?? "N/A"),
  }));

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, instances.length, shown.length, 0);

  const hints: string[] = [
    "Use tl_db_instance_health for deep inspection of a specific instance",
    "Use tl_db_security_audit for a security audit across all instances",
    "Use tl_db_cost_optimizer for right-sizing and reserved instance recommendations",
    ...(truncatedByPageCap ? [`Result truncated — ${allInstances.length} instances processed. Pass cursor="${marker}" to continue from this point.`] : []),
  ];

  const finalPagination = truncatedByPageCap ? { ...pagination, hasMore: true, nextCursor: marker } : pagination;
  return { content: trimmed, hints, pagination: finalPagination };
};
