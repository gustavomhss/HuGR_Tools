import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { RDSProvider } from "../../adapter/client.js";
import type { DbSecurityAuditParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import {
  DescribeDBInstancesCommand,
  DescribeDBSubnetGroupsCommand,
} from "@aws-sdk/client-rds";

export const dbSecurityAuditHandler = async (
  rawParams: DbSecurityAuditParams,
  ctx: ToolContext<RDSProvider>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as DbSecurityAuditParams;

  const [rInstances, rSubnetGroups] = await Promise.allSettled([
    ctx.provider.rds.send(new DescribeDBInstancesCommand({ MaxRecords: Math.min(params.limit ?? 50, 100) })),
    ctx.provider.rds.send(new DescribeDBSubnetGroupsCommand({})),
  ]);

  const instances = rInstances.status === "fulfilled" ? (rInstances.value.DBInstances ?? []) : [];
  if (instances.length === 0) {
    throw noDataError("DB instances", "this account/region");
  }

  const findings: Array<{ instance: string; severity: string; finding: string; category: string }> = [];
  let encryptedCount = 0;
  let publicCount = 0;
  let noSslCount = 0;
  let iamAuthCount = 0;
  let deletionProtCount = 0;

  for (const inst of instances) {
    const id = inst.DBInstanceIdentifier ?? "unknown";

    // Encryption check
    if (inst.StorageEncrypted) {
      encryptedCount++;
    } else {
      findings.push({ instance: id, severity: "HIGH", finding: "Storage encryption DISABLED", category: "encryption" });
    }

    // Public accessibility
    if (inst.PubliclyAccessible) {
      publicCount++;
      findings.push({ instance: id, severity: "CRITICAL", finding: "Publicly accessible (PubliclyAccessible=true)", category: "network" });
    }

    // Deletion protection
    if (inst.DeletionProtection) {
      deletionProtCount++;
    } else {
      findings.push({ instance: id, severity: "MEDIUM", finding: "Deletion protection DISABLED", category: "protection" });
    }

    // IAM auth
    if (inst.IAMDatabaseAuthenticationEnabled) {
      iamAuthCount++;
    }

    // Auto minor version upgrade
    if (!inst.AutoMinorVersionUpgrade) {
      findings.push({ instance: id, severity: "MEDIUM", finding: "Auto minor version upgrade DISABLED", category: "patching" });
    }

    // Backup retention too low
    const retention = inst.BackupRetentionPeriod ?? 0;
    if (retention < 7) {
      findings.push({ instance: id, severity: "HIGH", finding: `Backup retention only ${retention} days`, category: "backup" });
    }

    // Multi-AZ
    if (!inst.MultiAZ) {
      findings.push({ instance: id, severity: "LOW", finding: "Single-AZ deployment", category: "availability" });
    }

    // CA certificate check
    const ca = inst.CACertificateIdentifier ?? "";
    if (ca.includes("2019") || ca.includes("2015")) {
      findings.push({ instance: id, severity: "HIGH", finding: `Outdated CA certificate: ${sanitizeForOutput(ca)}`, category: "ssl" });
    }

    // Performance Insights
    if (!inst.PerformanceInsightsEnabled) {
      findings.push({ instance: id, severity: "LOW", finding: "Performance Insights not enabled", category: "observability" });
    }

    // Enhanced Monitoring
    if (!inst.MonitoringInterval || inst.MonitoringInterval === 0) {
      findings.push({ instance: id, severity: "LOW", finding: "Enhanced Monitoring not enabled", category: "observability" });
    }
  }

  findings.sort((a, b) => {
    const order: Record<string, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
    return (order[a.severity] ?? 4) - (order[b.severity] ?? 4);
  });

  const criticalCount = findings.filter(f => f.severity === "CRITICAL").length;
  const highCount = findings.filter(f => f.severity === "HIGH").length;

  const sections: string[] = [];
  sections.push("## RDS Security Audit");
  sections.push(`Instances scanned: ${instances.length}`);
  sections.push(`Encrypted: ${encryptedCount}/${instances.length}`);
  sections.push(`Publicly accessible: ${publicCount}`);
  sections.push(`Deletion protection: ${deletionProtCount}/${instances.length}`);
  sections.push(`IAM auth enabled: ${iamAuthCount}/${instances.length}`);
  sections.push(`Total findings: ${findings.length} (${criticalCount} critical, ${highCount} high)`);
  sections.push("");

  if (findings.length > 0) {
    sections.push("## Findings");
    const headers = ["Severity", "Instance", "Category", "Finding"];
    const rows = findings.slice(0, 30).map(f => ({
      Severity: f.severity,
      Instance: sanitizeForOutput(f.instance),
      Category: f.category,
      Finding: f.finding.slice(0, 100),
    }));
    sections.push(formatCSV(headers, rows));
  } else {
    sections.push("No security findings detected. All instances meet baseline security requirements.");
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, findings.length, Math.min(findings.length, 30), 0);

  const hints: string[] = [
    "Use tl_db_instance_health for detailed per-instance security review",
    "Use tl_db_subnet_groups to review network isolation",
    "Use tl_db_parameter_groups to check database-level security settings",
    ...(publicCount > 0 ? [`CRITICAL: ${publicCount} instance(s) are publicly accessible`] : []),
    ...(criticalCount > 0 ? [`${criticalCount} critical finding(s) require immediate attention`] : []),
  ];

  return { content: trimmed, hints, pagination };
};
