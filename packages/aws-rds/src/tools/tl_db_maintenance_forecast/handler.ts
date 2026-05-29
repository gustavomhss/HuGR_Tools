import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { RDSProvider } from "../../adapter/client.js";
import type { DbMaintenanceForecastParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import {
  DescribePendingMaintenanceActionsCommand,
  DescribeDBInstancesCommand,
  DescribeEventsCommand,
} from "@aws-sdk/client-rds";

export const dbMaintenanceForecastHandler = async (
  rawParams: DbMaintenanceForecastParams,
  ctx: ToolContext<RDSProvider>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as DbMaintenanceForecastParams;

  const [rMaint, rInstances, rEvents] = await Promise.allSettled([
    ctx.provider.rds.send(new DescribePendingMaintenanceActionsCommand({})),
    ctx.provider.rds.send(new DescribeDBInstancesCommand({ MaxRecords: Math.min(params.limit ?? 50, 100) })),
    ctx.provider.rds.send(new DescribeEventsCommand({ SourceType: "db-instance", Duration: 10080 })),
  ]);

  const maintActions = rMaint.status === "fulfilled" ? (rMaint.value.PendingMaintenanceActions ?? []) : [];
  const instances = rInstances.status === "fulfilled" ? (rInstances.value.DBInstances ?? []) : [];
  const events = rEvents.status === "fulfilled" ? (rEvents.value.Events ?? []) : [];

  // Build maintenance window map
  const windowMap = new Map<string, string>();
  for (const inst of instances) {
    windowMap.set(inst.DBInstanceIdentifier ?? "", inst.PreferredMaintenanceWindow ?? "N/A");
  }

  // Filter maintenance-related events
  const maintEvents = events.filter(e =>
    (e.EventCategories ?? []).some(c => c === "maintenance" || c === "notification")
  );

  const sections: string[] = [];
  sections.push("## RDS Maintenance Forecast");
  sections.push(`Pending actions: ${maintActions.reduce((sum, a) => sum + (a.PendingMaintenanceActionDetails?.length ?? 0), 0)}`);
  sections.push(`Instances with maintenance windows: ${instances.length}`);
  sections.push("");

  // Pending maintenance
  if (maintActions.length > 0) {
    sections.push("## Pending Maintenance Actions");
    const headers = ["Resource", "Action", "AutoApply", "OptIn", "Description"];
    const rows: Array<Record<string, string>> = [];

    for (const action of maintActions) {
      const resourceArn = action.ResourceIdentifier ?? "";
      const resourceId = resourceArn.split(":").pop() ?? resourceArn;
      for (const detail of action.PendingMaintenanceActionDetails ?? []) {
        rows.push({
          Resource: sanitizeForOutput(resourceId),
          Action: sanitizeForOutput(detail.Action ?? ""),
          AutoApply: detail.AutoAppliedAfterDate
            ? sanitizeForOutput(detail.AutoAppliedAfterDate.toISOString().slice(0, 10))
            : "N/A",
          OptIn: sanitizeForOutput(detail.OptInStatus ?? ""),
          Description: sanitizeForOutput(detail.Description ?? "").slice(0, 60),
        });
      }
    }

    sections.push(formatCSV(headers, rows));
  } else {
    sections.push("## Pending Maintenance Actions");
    sections.push("No pending maintenance actions.");
  }

  // Maintenance windows
  sections.push("");
  sections.push("## Maintenance Windows");
  if (instances.length > 0) {
    const wHeaders = ["Instance", "Window"];
    const wRows = instances.map(i => ({
      Instance: sanitizeForOutput(i.DBInstanceIdentifier ?? ""),
      Window: sanitizeForOutput(i.PreferredMaintenanceWindow ?? "N/A"),
    }));
    sections.push(formatCSV(wHeaders, wRows));
  }

  // Recent maintenance events
  if (maintEvents.length > 0) {
    sections.push("");
    sections.push("## Recent Maintenance Events (7d)");
    for (const evt of maintEvents.slice(0, 10)) {
      const date = evt.Date ? sanitizeForOutput(evt.Date.toISOString().slice(0, 16)) : "N/A";
      sections.push(`  ${date}: ${sanitizeForOutput(evt.SourceIdentifier ?? "")} — ${sanitizeForOutput(evt.Message ?? "")}`);
    }
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const total = maintActions.length + instances.length;
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, total, 0);

  const hints: string[] = [
    "Use tl_db_instance_health to check individual instance maintenance status",
    "Maintenance windows can be modified to fit your operational schedule",
    "Use tl_db_event_log with source_type=db-instance for historical maintenance events",
  ];

  return { content: trimmed, hints, pagination };
};
