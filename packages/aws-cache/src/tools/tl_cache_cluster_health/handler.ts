import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsCacheProvider } from "../../adapter/client.js";
import type { CacheClusterHealthParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { DescribeCacheClustersCommand, DescribeReplicationGroupsCommand } from "@aws-sdk/client-elasticache";

export const cacheClusterHealthHandler = async (
  params: CacheClusterHealthParams,
  ctx: ToolContext<AwsCacheProvider>,
): Promise<ToolResult> => {
  const limit = params.limit ?? 20;

  const [clustersResp, replResp] = await Promise.all([
    ctx.provider.elasticache.send(new DescribeCacheClustersCommand({ MaxRecords: Math.min(limit, 100), ShowCacheNodeInfo: true })),
    ctx.provider.elasticache.send(new DescribeReplicationGroupsCommand({ MaxRecords: Math.min(limit, 100) })),
  ]);

  const clusters = clustersResp.CacheClusters ?? [];
  const replGroups = replResp.ReplicationGroups ?? [];

  if (clusters.length === 0 && replGroups.length === 0) {
    throw noDataError("cache clusters", "this account/region");
  }

  const engineCounts: Record<string, number> = {};
  const statusCounts: Record<string, number> = {};
  for (const c of clusters) {
    const engine = c.Engine ?? "unknown";
    engineCounts[engine] = (engineCounts[engine] ?? 0) + 1;
    const status = c.CacheClusterStatus ?? "unknown";
    statusCounts[status] = (statusCounts[status] ?? 0) + 1;
  }

  const sections: string[] = [];
  sections.push(`## ElastiCache Cluster Health`);
  sections.push(`Clusters: ${clusters.length} | Replication Groups: ${replGroups.length}`);
  sections.push("");

  if (Object.keys(engineCounts).length > 0) {
    sections.push("Engine Distribution:");
    for (const [e, c] of Object.entries(engineCounts)) sections.push(`  ${e}: ${c}`);
    sections.push("");
  }

  if (clusters.length > 0) {
    sections.push("### Clusters");
    const headers = ["ClusterId", "Engine", "NodeType", "NumNodes", "Status", "EngineVersion"];
    const rows = clusters.map(c => ({
      ClusterId: sanitizeForOutput(c.CacheClusterId ?? ""),
      Engine: sanitizeForOutput(c.Engine ?? ""),
      NodeType: sanitizeForOutput(c.CacheNodeType ?? ""),
      NumNodes: String(c.NumCacheNodes ?? 0),
      Status: sanitizeForOutput(c.CacheClusterStatus ?? ""),
      EngineVersion: sanitizeForOutput(c.EngineVersion ?? ""),
    }));
    sections.push(formatCSV(headers, rows));
    sections.push("");
  }

  if (replGroups.length > 0) {
    sections.push("### Replication Groups");
    const rHeaders = ["GroupId", "Description", "Status", "ClusterEnabled", "MemberClusters"];
    const rRows = replGroups.map(r => ({
      GroupId: sanitizeForOutput(r.ReplicationGroupId ?? ""),
      Description: sanitizeForOutput(r.Description ?? "").slice(0, 40),
      Status: sanitizeForOutput(r.Status ?? ""),
      ClusterEnabled: r.ClusterEnabled ? "Yes" : "No",
      MemberClusters: String((r.MemberClusters ?? []).length),
    }));
    sections.push(formatCSV(rHeaders, rRows));
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const total = clusters.length + replGroups.length;
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, total, 0);

  return {
    content: trimmed,
    hints: [
      "Use tl_cache_parameter_audit to review parameter group configurations",
      "Use tl_cache_security_review for encryption and security posture",
    ],
    pagination,
  };
};
