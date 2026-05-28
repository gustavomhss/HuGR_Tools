import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsCacheProvider } from "../../adapter/client.js";
import type { RedshiftQueryPerformanceParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { DescribeReservedNodesCommand, DescribeClustersCommand } from "@aws-sdk/client-redshift";

export const redshiftQueryPerformanceHandler = async (
  params: RedshiftQueryPerformanceParams,
  ctx: ToolContext<AwsCacheProvider>,
): Promise<ToolResult> => {
  const limit = params.limit ?? 20;

  const [reservedResp, clustersResp] = await Promise.all([
    ctx.provider.redshift.send(new DescribeReservedNodesCommand({ MaxRecords: Math.min(limit, 100) })),
    ctx.provider.redshift.send(new DescribeClustersCommand({ MaxRecords: Math.min(limit, 100) })),
  ]);

  const reserved = reservedResp.ReservedNodes ?? [];
  const clusters = clustersResp.Clusters ?? [];

  if (reserved.length === 0 && clusters.length === 0) {
    throw noDataError("Redshift reserved nodes or clusters", "this account/region");
  }

  const sections: string[] = [];
  sections.push("## Redshift Performance Overview");
  sections.push(`Active clusters: ${clusters.length}`);
  sections.push(`Reserved nodes: ${reserved.length}`);
  sections.push("");

  if (clusters.length > 0) {
    sections.push("### Cluster Capacity");
    const cHeaders = ["ClusterId", "NodeType", "Nodes", "Status"];
    const cRows = clusters.map(c => ({
      ClusterId: sanitizeForOutput(c.ClusterIdentifier ?? ""),
      NodeType: sanitizeForOutput(c.NodeType ?? ""),
      Nodes: String(c.NumberOfNodes ?? 0),
      Status: sanitizeForOutput(c.ClusterStatus ?? ""),
    }));
    sections.push(formatCSV(cHeaders, cRows));
    sections.push("");
  }

  if (reserved.length > 0) {
    sections.push("### Reserved Nodes");
    const rHeaders = ["ReservedId", "NodeType", "Count", "State", "Duration", "FixedPrice", "RecurringCharges"];
    const rRows = reserved.map(r => ({
      ReservedId: sanitizeForOutput(r.ReservedNodeId ?? ""),
      NodeType: sanitizeForOutput(r.NodeType ?? ""),
      Count: String(r.NodeCount ?? 0),
      State: sanitizeForOutput(r.State ?? ""),
      Duration: `${r.Duration ?? 0}s`,
      FixedPrice: `$${(r.FixedPrice ?? 0).toFixed(2)}`,
      RecurringCharges: `$${((r.RecurringCharges ?? [])[0]?.RecurringChargeAmount ?? 0).toFixed(2)}/hr`,
    }));
    sections.push(formatCSV(rHeaders, rRows));
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const total = clusters.length + reserved.length;
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, total, 0);

  return {
    content: trimmed,
    hints: [
      "Use tl_redshift_cluster_status for detailed cluster configurations",
      "Use tl_redshift_snapshot_compliance for backup compliance",
    ],
    pagination,
  };
};
