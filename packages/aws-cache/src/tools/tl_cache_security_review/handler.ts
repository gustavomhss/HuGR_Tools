import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsCacheProvider } from "../../adapter/client.js";
import type { CacheSecurityReviewParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { DescribeCacheClustersCommand } from "@aws-sdk/client-elasticache";

export const cacheSecurityReviewHandler = async (
  params: CacheSecurityReviewParams,
  ctx: ToolContext<AwsCacheProvider>,
): Promise<ToolResult> => {
  const limit = params.limit ?? 20;

  const response = await ctx.provider.elasticache.send(new DescribeCacheClustersCommand({ MaxRecords: Math.min(limit, 100), ShowCacheNodeInfo: true }));
  const clusters = response.CacheClusters ?? [];

  if (clusters.length === 0) {
    throw noDataError("cache clusters", "this account/region");
  }

  const findings: Array<{ clusterId: string; severity: string; finding: string }> = [];

  for (const c of clusters) {
    const id = c.CacheClusterId ?? "unknown";

    if (!c.TransitEncryptionEnabled) {
      findings.push({ clusterId: id, severity: "HIGH", finding: "Transit encryption (TLS) disabled" });
    }
    if (!c.AtRestEncryptionEnabled) {
      findings.push({ clusterId: id, severity: "HIGH", finding: "At-rest encryption disabled" });
    }
    if (!c.AuthTokenEnabled) {
      findings.push({ clusterId: id, severity: "MEDIUM", finding: "AUTH token not enabled (no password)" });
    }
    if (c.Engine === "redis" && c.EngineVersion) {
      const major = parseInt(c.EngineVersion.split(".")[0] ?? "0", 10);
      if (major < 6) {
        findings.push({ clusterId: id, severity: "MEDIUM", finding: `Outdated engine version: ${sanitizeForOutput(c.EngineVersion)}` });
      }
    }
    if (!c.AutoMinorVersionUpgrade) {
      findings.push({ clusterId: id, severity: "LOW", finding: "Auto minor version upgrade disabled" });
    }
  }

  findings.sort((a, b) => {
    const order: Record<string, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
    return (order[a.severity] ?? 4) - (order[b.severity] ?? 4);
  });

  const sections: string[] = [];
  sections.push("## ElastiCache Security Review");
  sections.push(`Clusters scanned: ${clusters.length}`);
  sections.push(`Findings: ${findings.length}`);
  sections.push("");

  if (findings.length > 0) {
    const headers = ["Severity", "ClusterId", "Finding"];
    const rows = findings.map(f => ({
      Severity: f.severity,
      ClusterId: sanitizeForOutput(f.clusterId),
      Finding: f.finding.slice(0, 80),
    }));
    sections.push(formatCSV(headers, rows));
  } else {
    sections.push("No security findings detected. All clusters have encryption enabled.");
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, findings.length, findings.length, 0);

  return {
    content: trimmed,
    hints: [
      "Enable transit encryption (TLS) for all production clusters",
      "Enable at-rest encryption for data protection at rest",
      "Use tl_cache_cluster_health for overall cluster status",
    ],
    pagination,
  };
};
