import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { RDSProvider } from "../../adapter/client.js";
import type { DbClusterTopologyParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget, formatCSV } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import {
  DescribeDBClustersCommand,
  DescribeDBInstancesCommand,
} from "@aws-sdk/client-rds";

export const dbClusterTopologyHandler = async (
  rawParams: DbClusterTopologyParams,
  ctx: ToolContext<RDSProvider>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as DbClusterTopologyParams;

  const clusterCmd = params.cluster_id
    ? new DescribeDBClustersCommand({ DBClusterIdentifier: params.cluster_id })
    : new DescribeDBClustersCommand({});

  const [rClusters, rInstances] = await Promise.allSettled([
    ctx.provider.rds.send(clusterCmd),
    ctx.provider.rds.send(new DescribeDBInstancesCommand({})),
  ]);

  if (rClusters.status === "rejected") {
    const err = rClusters.reason as Error;
    if (err.name === "DBClusterNotFoundFault" || err.message.includes("not found")) {
      throw noDataError(params.cluster_id ?? "clusters", "RDS clusters");
    }
    throw err;
  }

  const clusters = rClusters.value.DBClusters ?? [];
  if (clusters.length === 0) {
    throw noDataError(params.cluster_id ?? "clusters", "this account/region");
  }

  const allInstances = rInstances.status === "fulfilled" ? (rInstances.value.DBInstances ?? []) : [];
  const instanceMap = new Map(allInstances.map(i => [i.DBInstanceIdentifier ?? "", i]));

  const sections: string[] = [];
  sections.push(`## Aurora/RDS Cluster Topology (${clusters.length} cluster${clusters.length > 1 ? "s" : ""})`);
  sections.push("");

  for (const cluster of clusters) {
    const cId = sanitizeForOutput(cluster.DBClusterIdentifier ?? "unknown");
    const cEngine = sanitizeForOutput(cluster.Engine ?? "unknown");
    const cVersion = sanitizeForOutput(cluster.EngineVersion ?? "unknown");
    const cStatus = sanitizeForOutput(cluster.Status ?? "unknown");
    const writerEp = sanitizeForOutput(cluster.Endpoint ?? "N/A");
    const readerEp = sanitizeForOutput(cluster.ReaderEndpoint ?? "N/A");
    const members = cluster.DBClusterMembers ?? [];
    const multiAZ = cluster.MultiAZ ?? false;
    const encrypted = cluster.StorageEncrypted ?? false;
    const backupRet = cluster.BackupRetentionPeriod ?? 0;

    sections.push(`### Cluster: ${cId}`);
    sections.push(`Engine: ${cEngine} ${cVersion} | Status: ${cStatus}`);
    sections.push(`Multi-AZ: ${multiAZ ? "yes" : "no"} | Encrypted: ${encrypted ? "yes" : "no"} | Backup: ${backupRet}d`);
    sections.push(`Writer: ${writerEp}`);
    sections.push(`Reader: ${readerEp}`);
    sections.push("");

    // Member instances
    if (members.length > 0) {
      const headers = ["Instance", "Role", "Class", "Status", "AZ"];
      const rows = members.map(m => {
        const memberId = m.DBInstanceIdentifier ?? "";
        const inst = instanceMap.get(memberId);
        return {
          Instance: sanitizeForOutput(memberId),
          Role: m.IsClusterWriter ? "WRITER" : "READER",
          Class: sanitizeForOutput(inst?.DBInstanceClass ?? "N/A"),
          Status: sanitizeForOutput(inst?.DBInstanceStatus ?? "N/A"),
          AZ: sanitizeForOutput(inst?.AvailabilityZone ?? "N/A"),
        };
      });
      sections.push(formatCSV(headers, rows));
      sections.push("");
    }
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, clusters.length, clusters.length, 0);

  const hints: string[] = [
    "Use tl_db_instance_health for deep inspection of a specific member instance",
    "Use tl_db_security_audit to check encryption and access controls",
    "Use tl_db_backup_compliance to verify cluster backup policies",
  ];

  return { content: trimmed, hints, pagination };
};
