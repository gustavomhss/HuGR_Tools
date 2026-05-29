import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { RDSProvider } from "../../adapter/client.js";
import type { DbInstanceHealthParams } from "./schema.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import {
  DescribeDBInstancesCommand,
  DescribePendingMaintenanceActionsCommand,
  DescribeEventsCommand,
  DescribeDBInstanceAutomatedBackupsCommand,
} from "@aws-sdk/client-rds";

export const dbInstanceHealthHandler = async (
  rawParams: DbInstanceHealthParams,
  ctx: ToolContext<RDSProvider>,
): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "db_instance_id");
  const params = rawParams as unknown as DbInstanceHealthParams;
  const dbId = params.db_instance_id;

  const [rInstance, rMaint, rEvents, rBackups] = await Promise.allSettled([
    ctx.provider.rds.send(new DescribeDBInstancesCommand({ DBInstanceIdentifier: dbId })),
    ctx.provider.rds.send(new DescribePendingMaintenanceActionsCommand({ ResourceIdentifier: dbId })),
    ctx.provider.rds.send(new DescribeEventsCommand({ SourceIdentifier: dbId, SourceType: "db-instance", Duration: 1440 })),
    ctx.provider.rds.send(new DescribeDBInstanceAutomatedBackupsCommand({ DBInstanceIdentifier: dbId })),
  ]);

  if (rInstance.status === "rejected") {
    const err = rInstance.reason as Error;
    if (err.name === "DBInstanceNotFoundFault" || err.message.includes("not found")) {
      throw noDataError(dbId, "RDS instances");
    }
    throw err;
  }

  const instances = rInstance.value.DBInstances ?? [];
  if (instances.length === 0) {
    throw noDataError(dbId, "RDS instances");
  }

  const inst = instances[0]!;
  const safeName = sanitizeForOutput(inst.DBInstanceIdentifier ?? dbId);
  const engine = sanitizeForOutput(inst.Engine ?? "unknown");
  const version = sanitizeForOutput(inst.EngineVersion ?? "unknown");
  const instanceClass = sanitizeForOutput(inst.DBInstanceClass ?? "unknown");
  const status = sanitizeForOutput(inst.DBInstanceStatus ?? "unknown");
  const multiAZ = inst.MultiAZ ?? false;
  const storage = inst.AllocatedStorage ?? 0;
  const storageType = sanitizeForOutput(inst.StorageType ?? "unknown");
  const encrypted = inst.StorageEncrypted ?? false;
  const autoUpgrade = inst.AutoMinorVersionUpgrade ?? false;
  const backupRetention = inst.BackupRetentionPeriod ?? 0;
  const endpoint = sanitizeForOutput(inst.Endpoint?.Address ?? "N/A");
  const port = inst.Endpoint?.Port ?? 0;
  const az = sanitizeForOutput(inst.AvailabilityZone ?? "N/A");
  const vpcId = sanitizeForOutput(inst.DBSubnetGroup?.VpcId ?? "N/A");
  const caCert = sanitizeForOutput(inst.CACertificateIdentifier ?? "N/A");

  const sections: string[] = [];

  // Instance summary
  sections.push(`## Instance: ${safeName}`);
  sections.push(`Engine: ${engine} ${version} | Class: ${instanceClass}`);
  sections.push(`Status: ${status} | Multi-AZ: ${multiAZ ? "yes" : "no"}`);
  sections.push(`Storage: ${storage} GiB (${storageType}) | Encrypted: ${encrypted ? "yes" : "no"}`);
  sections.push(`Endpoint: ${endpoint}:${port}`);
  sections.push(`AZ: ${az} | VPC: ${vpcId}`);
  sections.push(`Auto Minor Upgrade: ${autoUpgrade ? "yes" : "no"} | CA: ${caCert}`);
  sections.push(`Backup Retention: ${backupRetention} days`);

  // Pending maintenance
  sections.push("");
  sections.push("## Pending Maintenance");
  if (rMaint.status === "fulfilled") {
    const actions = rMaint.value.PendingMaintenanceActions ?? [];
    if (actions.length === 0) {
      sections.push("No pending maintenance actions.");
    } else {
      for (const action of actions) {
        for (const detail of action.PendingMaintenanceActionDetails ?? []) {
          const act = sanitizeForOutput(detail.Action ?? "unknown");
          const autoDate = detail.AutoAppliedAfterDate
            ? sanitizeForOutput(detail.AutoAppliedAfterDate.toISOString().slice(0, 10))
            : "N/A";
          const desc = sanitizeForOutput(detail.Description ?? "");
          sections.push(`  ${act}: auto-apply ${autoDate} — ${desc}`);
        }
      }
    }
  } else {
    sections.push("Could not retrieve maintenance data.");
  }

  // Recent events (last 24h)
  sections.push("");
  sections.push("## Recent Events (24h)");
  if (rEvents.status === "fulfilled") {
    const events = rEvents.value.Events ?? [];
    if (events.length === 0) {
      sections.push("No recent events.");
    } else {
      for (const evt of events.slice(0, 10)) {
        const date = evt.Date ? sanitizeForOutput(evt.Date.toISOString().slice(0, 16)) : "unknown";
        const msg = sanitizeForOutput(evt.Message ?? "");
        sections.push(`  ${date}: ${msg}`);
      }
      if (events.length > 10) {
        sections.push(`  ... and ${events.length - 10} more events`);
      }
    }
  } else {
    sections.push("Could not retrieve events.");
  }

  // Automated backups
  sections.push("");
  sections.push("## Automated Backups");
  if (rBackups.status === "fulfilled") {
    const backups = rBackups.value.DBInstanceAutomatedBackups ?? [];
    if (backups.length === 0) {
      sections.push("No automated backups found.");
    } else {
      const latest = backups[0]!;
      const bStatus = sanitizeForOutput(latest.Status ?? "unknown");
      const bRegion = sanitizeForOutput(latest.Region ?? "unknown");
      const bStorage = latest.AllocatedStorage ?? 0;
      sections.push(`Status: ${bStatus} | Region: ${bRegion} | Storage: ${bStorage} GiB`);
      sections.push(`Total automated backups: ${backups.length}`);
    }
  } else {
    sections.push("Could not retrieve backup data.");
  }

  // Health assessment
  sections.push("");
  sections.push("## Health Assessment");
  const concerns: string[] = [];
  if (status !== "available") concerns.push(`Instance status: ${status}`);
  if (!multiAZ) concerns.push("Single-AZ deployment (no failover)");
  if (!encrypted) concerns.push("Storage is NOT encrypted");
  if (backupRetention < 7) concerns.push(`Backup retention only ${backupRetention} days (recommend >= 7)`);
  if (!autoUpgrade) concerns.push("Auto minor version upgrade is disabled");

  if (concerns.length === 0) {
    sections.push("Health: GOOD — no concerns detected");
  } else {
    sections.push(`Health: ${concerns.length <= 2 ? "WARNING" : "CRITICAL"} — ${concerns.length} concern(s)`);
    for (const c of concerns) sections.push(`  - ${c}`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

  const hints: string[] = [
    "Use tl_db_security_audit for a comprehensive security review",
    "Use tl_db_backup_compliance to verify backup policies",
    "Use tl_db_maintenance_forecast for upcoming maintenance windows",
    ...(concerns.length > 0 ? [`${concerns.length} health concern(s) detected — review the assessment above`] : []),
  ];

  return { content: trimmed, hints, pagination };
};
