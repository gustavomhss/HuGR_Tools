import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsCacheProvider } from "../../adapter/client.js";
import type { RedshiftSnapshotComplianceParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { DescribeClusterSnapshotsCommand } from "@aws-sdk/client-redshift";

export const redshiftSnapshotComplianceHandler = async (
  params: RedshiftSnapshotComplianceParams,
  ctx: ToolContext<AwsCacheProvider>,
): Promise<ToolResult> => {
  const limit = params.limit ?? 20;

  const response = await ctx.provider.redshift.send(new DescribeClusterSnapshotsCommand({
    MaxRecords: Math.min(limit, 100),
    ...(params.cluster_identifier ? { ClusterIdentifier: params.cluster_identifier } : {}),
  }));

  const snapshots = response.Snapshots ?? [];
  if (snapshots.length === 0) {
    throw noDataError("Redshift snapshots", params.cluster_identifier ?? "this account/region");
  }

  let encrypted = 0;
  let unencrypted = 0;
  let automated = 0;
  let manual = 0;

  for (const s of snapshots) {
    if (s.Encrypted) encrypted++; else unencrypted++;
    if (s.SnapshotType === "automated") automated++; else manual++;
  }

  const sections: string[] = [];
  sections.push("## Redshift Snapshot Compliance");
  sections.push(`Total snapshots: ${snapshots.length}`);
  sections.push(`Encrypted: ${encrypted} | Unencrypted: ${unencrypted}`);
  sections.push(`Automated: ${automated} | Manual: ${manual}`);
  sections.push("");

  const headers = ["SnapshotId", "Cluster", "Type", "Status", "Encrypted", "CreatedAt", "SizeGB"];
  const rows = snapshots.slice(0, 20).map(s => ({
    SnapshotId: sanitizeForOutput(s.SnapshotIdentifier ?? ""),
    Cluster: sanitizeForOutput(s.ClusterIdentifier ?? ""),
    Type: sanitizeForOutput(s.SnapshotType ?? ""),
    Status: sanitizeForOutput(s.Status ?? ""),
    Encrypted: s.Encrypted ? "Yes" : "No",
    CreatedAt: sanitizeForOutput(s.SnapshotCreateTime?.toISOString().slice(0, 10) ?? ""),
    SizeGB: String(((s.TotalBackupSizeInMegaBytes ?? 0) / 1024).toFixed(1)),
  }));
  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, snapshots.length, rows.length, 0);

  return {
    content: trimmed,
    hints: [
      "Use tl_redshift_cluster_status for cluster-level details",
      ...(unencrypted > 0 ? [`${unencrypted} unencrypted snapshot(s) — enable encryption for compliance`] : []),
    ],
    pagination,
  };
};
