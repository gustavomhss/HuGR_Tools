import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { RDSProvider } from "../../adapter/client.js";
import type { DbBackupComplianceParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import {
  DescribeDBInstancesCommand,
  DescribeDBSnapshotsCommand,
  DescribeDBInstanceAutomatedBackupsCommand,
} from "@aws-sdk/client-rds";

export const dbBackupComplianceHandler = async (
  rawParams: DbBackupComplianceParams,
  ctx: ToolContext<RDSProvider>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as DbBackupComplianceParams;
  const minRetention = params.min_retention_days ?? 7;

  const [rInstances, rSnapshots, rAutoBackups] = await Promise.allSettled([
    ctx.provider.rds.send(new DescribeDBInstancesCommand({})),
    ctx.provider.rds.send(new DescribeDBSnapshotsCommand({ SnapshotType: "automated", MaxRecords: 100 })),
    ctx.provider.rds.send(new DescribeDBInstanceAutomatedBackupsCommand({})),
  ]);

  const instances = rInstances.status === "fulfilled" ? (rInstances.value.DBInstances ?? []) : [];
  if (instances.length === 0) {
    throw noDataError("DB instances", "this account/region");
  }

  const snapshots = rSnapshots.status === "fulfilled" ? (rSnapshots.value.DBSnapshots ?? []) : [];
  const autoBackups = rAutoBackups.status === "fulfilled" ? (rAutoBackups.value.DBInstanceAutomatedBackups ?? []) : [];

  // Build snapshot age map
  const latestSnapshotMap = new Map<string, Date>();
  for (const s of snapshots) {
    const dbId = s.DBInstanceIdentifier ?? "";
    const created = s.SnapshotCreateTime;
    if (created) {
      const existing = latestSnapshotMap.get(dbId);
      if (!existing || created > existing) {
        latestSnapshotMap.set(dbId, created);
      }
    }
  }

  const autoBackupSet = new Set(autoBackups.map(b => b.DBInstanceIdentifier ?? ""));

  const now = new Date();
  let compliantCount = 0;
  let nonCompliantCount = 0;
  const findings: Array<{ id: string; severity: string; finding: string }> = [];

  const rows: Array<Record<string, string>> = [];

  for (const inst of instances) {
    const id = inst.DBInstanceIdentifier ?? "";
    const retention = inst.BackupRetentionPeriod ?? 0;
    const encrypted = inst.StorageEncrypted ?? false;
    const hasAutoBackup = autoBackupSet.has(id);
    const latestSnapshot = latestSnapshotMap.get(id);
    const snapshotAgeDays = latestSnapshot
      ? Math.floor((now.getTime() - latestSnapshot.getTime()) / (1000 * 60 * 60 * 24))
      : null;

    let compliant = true;

    if (retention < minRetention) {
      compliant = false;
      findings.push({ id, severity: "HIGH", finding: `Retention ${retention}d < required ${minRetention}d` });
    }
    if (!encrypted) {
      findings.push({ id, severity: "MEDIUM", finding: "Backups not encrypted (storage unencrypted)" });
    }
    if (retention === 0) {
      compliant = false;
      findings.push({ id, severity: "CRITICAL", finding: "Automated backups DISABLED (retention=0)" });
    }
    if (snapshotAgeDays !== null && snapshotAgeDays > 2) {
      findings.push({ id, severity: "MEDIUM", finding: `Latest snapshot is ${snapshotAgeDays} days old` });
    }

    if (compliant) compliantCount++; else nonCompliantCount++;

    rows.push({
      Instance: sanitizeForOutput(id),
      Engine: sanitizeForOutput(inst.Engine ?? ""),
      Retention: `${retention}d`,
      Encrypted: encrypted ? "yes" : "no",
      AutoBackup: hasAutoBackup ? "yes" : "no",
      SnapshotAge: snapshotAgeDays !== null ? `${snapshotAgeDays}d` : "N/A",
      Compliant: compliant ? "PASS" : "FAIL",
    });
  }

  findings.sort((a, b) => {
    const order: Record<string, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
    return (order[a.severity] ?? 4) - (order[b.severity] ?? 4);
  });

  const sections: string[] = [];
  sections.push("## Backup Compliance Report");
  sections.push(`Policy: minimum ${minRetention}-day retention`);
  sections.push(`Compliant: ${compliantCount}/${instances.length} | Non-Compliant: ${nonCompliantCount}/${instances.length}`);
  sections.push(`Findings: ${findings.length}`);
  sections.push("");

  const headers = ["Instance", "Engine", "Retention", "Encrypted", "AutoBackup", "SnapshotAge", "Compliant"];
  sections.push(formatCSV(headers, rows));

  if (findings.length > 0) {
    sections.push("");
    sections.push("## Findings");
    const fHeaders = ["Severity", "Instance", "Finding"];
    const fRows = findings.map(f => ({
      Severity: f.severity,
      Instance: sanitizeForOutput(f.id),
      Finding: f.finding.slice(0, 120),
    }));
    sections.push(formatCSV(fHeaders, fRows));
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, instances.length, instances.length, 0);

  const hints: string[] = [
    "Use tl_db_snapshot_inventory for a detailed view of all snapshots",
    "Use tl_db_instance_health for per-instance backup details",
    ...(nonCompliantCount > 0 ? [`ALERT: ${nonCompliantCount} instance(s) non-compliant with ${minRetention}-day retention policy`] : []),
  ];

  return { content: trimmed, hints, pagination };
};
