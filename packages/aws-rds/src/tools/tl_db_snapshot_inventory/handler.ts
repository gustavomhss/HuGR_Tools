import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { RDSProvider } from "../../adapter/client.js";
import type { DbSnapshotInventoryParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import {
  DescribeDBSnapshotsCommand,
  DescribeDBClusterSnapshotsCommand,
  type DBSnapshot,
  type DBClusterSnapshot,
} from "@aws-sdk/client-rds";

function resolveMaxPages(env?: Record<string, unknown>): number {
  const raw = env?.["HUGR_MAX_PAGES"];
  if (typeof raw === "string") {
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 1 && n <= 200) return Math.floor(n);
  }
  return 10;
}

export const dbSnapshotInventoryHandler = async (
  rawParams: DbSnapshotInventoryParams,
  ctx: ToolContext<RDSProvider>,
): Promise<ToolResult> => {
  const params = rawParams;
  const MAX_PAGES = resolveMaxPages(ctx.env);

  // Paginate DB instance snapshots (primary stream; cursor applies here)
  const dbSnapshots: DBSnapshot[] = [];
  let nextMarkerDb: string | undefined = params.cursor;
  let truncatedDb = false;
  for (let page = 0; page < MAX_PAGES; page++) {
    const resp = await ctx.provider.rds.send(new DescribeDBSnapshotsCommand({
      DBInstanceIdentifier: params.db_instance_id,
      SnapshotType: params.snapshot_type,
      MaxRecords: 100,
      Marker: nextMarkerDb,
    }));
    dbSnapshots.push(...(resp.DBSnapshots ?? []));
    nextMarkerDb = resp.Marker;
    if (!nextMarkerDb) break;
  }
  if (nextMarkerDb) truncatedDb = true;

  // Paginate DB cluster snapshots
  const clusterSnapshots: DBClusterSnapshot[] = [];
  let nextMarkerCluster: string | undefined;
  let truncatedCluster = false;
  for (let page = 0; page < MAX_PAGES; page++) {
    const resp = await ctx.provider.rds.send(new DescribeDBClusterSnapshotsCommand({
      MaxRecords: 100,
      Marker: nextMarkerCluster,
    })).catch(() => ({ DBClusterSnapshots: [] as DBClusterSnapshot[], Marker: undefined }));
    clusterSnapshots.push(...(resp.DBClusterSnapshots ?? []));
    nextMarkerCluster = resp.Marker;
    if (!nextMarkerCluster) break;
  }
  if (nextMarkerCluster) truncatedCluster = true;

  const truncated = truncatedDb || truncatedCluster;

  if (dbSnapshots.length === 0 && clusterSnapshots.length === 0) {
    throw noDataError("snapshots", params.db_instance_id ?? "this account/region");
  }

  const sections: string[] = [];

  // DB Instance Snapshots
  if (dbSnapshots.length > 0) {
    sections.push(`## DB Instance Snapshots (${dbSnapshots.length})`);
    sections.push("");

    const typeCounts: Record<string, number> = {};
    let encryptedCount = 0;
    for (const s of dbSnapshots) {
      const t = s.SnapshotType ?? "unknown";
      typeCounts[t] = (typeCounts[t] ?? 0) + 1;
      if (s.Encrypted) encryptedCount++;
    }

    sections.push("Type Distribution:");
    for (const [t, c] of Object.entries(typeCounts)) sections.push(`  ${t}: ${c}`);
    sections.push(`Encrypted: ${encryptedCount}/${dbSnapshots.length}`);
    sections.push("");

    const headers = ["Snapshot", "DBInstance", "Engine", "Status", "Type", "Encrypted", "GiB", "Created"];
    const rows = dbSnapshots.slice(0, 15).map(s => ({
      Snapshot: sanitizeForOutput(s.DBSnapshotIdentifier ?? ""),
      DBInstance: sanitizeForOutput(s.DBInstanceIdentifier ?? ""),
      Engine: sanitizeForOutput(s.Engine ?? ""),
      Status: sanitizeForOutput(s.Status ?? ""),
      Type: sanitizeForOutput(s.SnapshotType ?? ""),
      Encrypted: s.Encrypted ? "yes" : "no",
      GiB: `${s.AllocatedStorage ?? 0}`,
      Created: s.SnapshotCreateTime ? sanitizeForOutput(s.SnapshotCreateTime.toISOString().slice(0, 10)) : "N/A",
    }));
    sections.push(formatCSV(headers, rows));
  }

  // Cluster Snapshots
  if (clusterSnapshots.length > 0) {
    sections.push("");
    sections.push(`## Cluster Snapshots (${clusterSnapshots.length})`);
    sections.push("");

    const headers = ["Snapshot", "Cluster", "Engine", "Status", "Type", "Encrypted"];
    const rows = clusterSnapshots.slice(0, 10).map(s => ({
      Snapshot: sanitizeForOutput(s.DBClusterSnapshotIdentifier ?? ""),
      Cluster: sanitizeForOutput(s.DBClusterIdentifier ?? ""),
      Engine: sanitizeForOutput(s.Engine ?? ""),
      Status: sanitizeForOutput(s.Status ?? ""),
      Type: sanitizeForOutput(s.SnapshotType ?? ""),
      Encrypted: s.StorageEncrypted ? "yes" : "no",
    }));
    sections.push(formatCSV(headers, rows));
  }

  const content = sections.join("\n");
  const total = dbSnapshots.length + clusterSnapshots.length;
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, total, 0);

  const baseHints: string[] = [
    "Use tl_db_backup_compliance for a compliance-focused backup review",
    "Manual snapshots do not auto-delete — review storage costs periodically",
    "Use tl_db_instance_health to check backup retention settings per instance",
    ...(truncatedDb ? ["Note: cursor applies to DB instance snapshots only; cluster snapshots are fetched independently and may be incomplete if their stream also exceeded the page cap."] : []),
  ];
  const hints = truncated
    ? [...baseHints, `Output truncated — ${dbSnapshots.length} DB instance snapshots processed. Pass cursor="${nextMarkerDb}" to continue the DB instance snapshot stream.`]
    : baseHints;

  const finalPagination = truncatedDb && nextMarkerDb
    ? { ...pagination, hasMore: true, nextCursor: nextMarkerDb }
    : pagination;
  return { content: trimmed, hints, pagination: finalPagination };
};
