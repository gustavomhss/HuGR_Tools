import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsBackupProvider } from "../../adapter/client.js";
import type { BackupPlanComplianceParams } from "./schema.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";
import {
  ListBackupPlansCommand,
  GetBackupPlanCommand,
} from "@aws-sdk/client-backup";

export const backupPlanComplianceHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<AwsBackupProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as BackupPlanComplianceParams;

  // Single plan deep-dive
  if (params.plan_id) {
    const detail = await ctx.provider.backup.send(
      new GetBackupPlanCommand({ BackupPlanId: params.plan_id }),
    );

    const plan = detail.BackupPlan;
    if (!plan) {
      throw noDataError(params.plan_id, "backup plans");
    }

    const sections: string[] = [];
    sections.push(`## Backup Plan: ${sanitizeForOutput(plan.BackupPlanName ?? params.plan_id)}`);
    sections.push(`Plan ID: ${sanitizeForOutput(detail.BackupPlanId ?? "")}`);
    sections.push(`Version ID: ${sanitizeForOutput(detail.VersionId ?? "")}`);
    sections.push(`Created: ${sanitizeForOutput(detail.CreationDate?.toISOString() ?? "unknown")}`);
    sections.push(`Last Execution: ${sanitizeForOutput(detail.LastExecutionDate?.toISOString() ?? "never")}`);

    // Rules
    const rules = plan.Rules ?? [];
    sections.push("");
    sections.push(`## Backup Rules (${rules.length})`);

    const complianceIssues: string[] = [];
    for (const rule of rules) {
      const ruleName = sanitizeForOutput(rule.RuleName ?? "unnamed");
      const vault = sanitizeForOutput(rule.TargetBackupVaultName ?? "");
      const schedule = sanitizeForOutput(rule.ScheduleExpression ?? "none");
      const lifecycle = rule.Lifecycle;
      const deleteAfter = lifecycle?.DeleteAfterDays ?? "never";
      const moveToCold = lifecycle?.MoveToColdStorageAfterDays ?? "never";

      sections.push(`  ${ruleName}:`);
      sections.push(`    Target Vault: ${vault}`);
      sections.push(`    Schedule: ${schedule}`);
      sections.push(`    Delete After: ${deleteAfter} days`);
      sections.push(`    Cold Storage After: ${moveToCold} days`);
      sections.push(`    Start Window: ${rule.StartWindowMinutes ?? "default"} min`);
      sections.push(`    Completion Window: ${rule.CompletionWindowMinutes ?? "default"} min`);

      // Compliance checks
      if (!rule.ScheduleExpression) {
        complianceIssues.push(`Rule '${ruleName}' has no schedule (on-demand only)`);
      }
      if (deleteAfter === "never") {
        complianceIssues.push(`Rule '${ruleName}' has no retention policy (backups never deleted)`);
      }
    }

    // Advanced settings
    if (plan.AdvancedBackupSettings && plan.AdvancedBackupSettings.length > 0) {
      sections.push("");
      sections.push("## Advanced Settings");
      for (const setting of plan.AdvancedBackupSettings) {
        sections.push(`  Resource Type: ${sanitizeForOutput(setting.ResourceType ?? "")}`);
      }
    }

    // Compliance assessment
    sections.push("");
    sections.push("## Compliance Assessment");
    if (complianceIssues.length === 0) {
      sections.push("Compliance: PASS");
    } else {
      sections.push("Compliance: REVIEW NEEDED");
      for (const issue of complianceIssues) sections.push(`  - ${issue}`);
    }

    const content = sections.join("\n");
    const budget = getTokenBudget("detailed");
    const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

    return {
      content: trimmed,
      hints: [
        "Use tl_backup_job_status to check recent job success rates for this plan",
        "Use tl_backup_vault_inventory to inspect target vaults",
        "Use tl_recovery_point_audit to verify recovery points are being created",
      ],
      pagination,
    };
  }

  // List all plans
  const response = await ctx.provider.backup.send(
    new ListBackupPlansCommand({ MaxResults: params.limit ?? 20 }),
  );
  const plans = response.BackupPlansList ?? [];

  if (plans.length === 0) {
    throw noDataError("backup plans", "this account/region");
  }

  const sections: string[] = [];
  sections.push(`## AWS Backup Plans (${plans.length})`);
  sections.push("");

  const maxResults = getMaxResults("concise");
  const shown = plans.slice(0, maxResults);

  const headers = ["Name", "PlanID", "Created", "LastExecution"];
  const rows = shown.map((p) => ({
    Name: sanitizeForOutput(p.BackupPlanName ?? ""),
    PlanID: sanitizeForOutput(p.BackupPlanId ?? "").slice(0, 20),
    Created: sanitizeForOutput(p.CreationDate?.toISOString().slice(0, 10) ?? ""),
    LastExecution: sanitizeForOutput(p.LastExecutionDate?.toISOString().slice(0, 10) ?? "never"),
  }));

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, plans.length, shown.length, 0);

  return {
    content: trimmed,
    hints: [
      "Use tl_backup_plan_compliance with plan_id for deep compliance inspection",
      "Use tl_backup_job_status to check backup job success/failure rates",
    ],
    pagination,
  };
};
