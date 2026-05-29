import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { RDSProvider } from "../../adapter/client.js";
import type { DbSnapshotInventoryParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import {
  DescribeDBSnapshotsCommand,
  DescribeDBClusterSnapshotsCommand,
} from "@aws-sdk/client-rds";

export const dbSnapshotInventoryHandler = async (
  rawParams: DbSnapshotInventoryParams,
  ctx: ToolContext<RDSProvider>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as DbSnapshotInventoryParams;

  const [rSnapshots, rClusterSnapshots] = await Promise.allSettled([
    ctx.provider.rds.send(new DescribeDBSnapshotsCommand({
      DBInstanceIdentifier: params.db_instance_id,
      SnapshotType: params.snapshot_type,
      MaxRecords: Math.min(params.limit ?? 20, 100),
    })),
    ctx.provider.rds.send(new DescribeDBClusterSnapshotsCommand({
      MaxRecords: Math.min(params.limit ?? 20, 100),
    })),
  ]);

  const dbSnapshots = rSnapshots.status === "fulfilled" ? (rSnapshots.value.DBSnapshots ?? []) : [];
  const clusterSnapshots = rClusterSnapshots.status === "fulfilled" ? (rClusterSnapshots.value.DBClusterSnapshots ?? []) : [];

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

  const hints: string[] = [
    "Use tl_db_backup_compliance for a compliance-focused backup review",
    "Manual snapshots do not auto-delete — review storage costs periodically",
    "Use tl_db_instance_health to check backup retention settings per instance",
  ];

  return { content: trimmed, hints, pagination };
};
