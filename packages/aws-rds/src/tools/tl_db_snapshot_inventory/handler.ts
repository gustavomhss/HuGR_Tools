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

function encodeCursor(db?: string, cluster?: string): string | undefined {
  if (!db && !cluster) return undefined;
  return Buffer.from(JSON.stringify({ db, cluster })).toString("base64");
}

function decodeCursor(cursor?: string): { db?: string; cluster?: string } {
  if (!cursor) return {};
  try {
    return JSON.parse(Buffer.from(cursor, "base64").toString("utf-8"));
  } catch {
    return {};
  }
}

export const dbSnapshotInventoryHandler = async (
  rawParams: DbSnapshotInventoryParams,
  ctx: ToolContext<RDSProvider>,
): Promise<ToolResult> => {
  const params = rawParams;
  const MAX_PAGES = resolveMaxPages(ctx.env);

  const { db: initialDbMarker, cluster: initialClusterMarker } = decodeCursor(params.cursor);

  // Paginate DB instance snapshots
  const dbSnapshots: DBSnapshot[] = [];
  let nextMarkerDb: string | undefined = initialDbMarker;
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
  let nextMarkerCluster: string | undefined = initialClusterMarker;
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

  const nextCursor = encodeCursor(
    truncatedDb ? nextMarkerDb : undefined,
    truncatedCluster ? nextMarkerCluster : undefined,
  );

  const baseHints: string[] = [
    "Use tl_db_backup_compliance for a compliance-focused backup review",
    "Manual snapshots do not auto-delete — review storage costs periodically",
    "Use tl_db_instance_health to check backup retention settings per instance",
    ...(truncated ? ["Note: cursor applies to DB instance snapshots only; cluster snapshots are fetched independently and may be incomplete if their stream also exceeded the page cap."] : []),
  ];
  const hints = truncated && nextCursor
    ? [...baseHints, `Output truncated — ${dbSnapshots.length} DB instance snapshots processed. Pass cursor="${nextCursor}" to continue.`]
    : baseHints;

  const finalPagination = nextCursor
    ? { ...pagination, hasMore: true, nextCursor }
    : pagination;
  return { content: trimmed, hints, pagination: finalPagination };
};
