import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsCacheProvider } from "../../adapter/client.js";
import type { RedshiftClusterStatusParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { DescribeClustersCommand } from "@aws-sdk/client-redshift";

export const redshiftClusterStatusHandler = async (
  params: RedshiftClusterStatusParams,
  ctx: ToolContext<AwsCacheProvider>,
): Promise<ToolResult> => {
  const limit = params.limit ?? 20;

  const response = await ctx.provider.redshift.send(new DescribeClustersCommand({ MaxRecords: Math.min(limit, 100) }));
  const clusters = response.Clusters ?? [];

  if (clusters.length === 0) {
    throw noDataError("Redshift clusters", "this account/region");
  }

  const sections: string[] = [];
  sections.push(`## Redshift Cluster Status (${clusters.length})`);
  sections.push("");

  const headers = ["ClusterId", "NodeType", "NumNodes", "Status", "DBName", "Encrypted", "Version", "VpcId"];
  const rows = clusters.map(c => ({
    ClusterId: sanitizeForOutput(c.ClusterIdentifier ?? ""),
    NodeType: sanitizeForOutput(c.NodeType ?? ""),
    NumNodes: String(c.NumberOfNodes ?? 0),
    Status: sanitizeForOutput(c.ClusterStatus ?? ""),
    DBName: sanitizeForOutput(c.DBName ?? ""),
    Encrypted: c.Encrypted ? "Yes" : "No",
    Version: sanitizeForOutput(c.ClusterVersion ?? ""),
    VpcId: sanitizeForOutput(c.VpcId ?? "N/A"),
  }));
  sections.push(formatCSV(headers, rows));

  // Findings
  const findings: string[] = [];
  for (const c of clusters) {
    if (!c.Encrypted) findings.push(`${sanitizeForOutput(c.ClusterIdentifier ?? "")}: NOT encrypted`);
    if (c.PubliclyAccessible) findings.push(`${sanitizeForOutput(c.ClusterIdentifier ?? "")}: Publicly accessible`);
  }
  if (findings.length > 0) {
    sections.push("");
    sections.push("### Security Findings");
    for (const f of findings) sections.push(`  - ${f}`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, clusters.length, rows.length, 0);

  return {
    content: trimmed,
    hints: [
      "Use tl_redshift_snapshot_compliance for backup status",
      "Use tl_redshift_query_performance for reserved node utilization",
      ...(findings.length > 0 ? [`${findings.length} security finding(s) detected`] : []),
    ],
    pagination,
  };
};
