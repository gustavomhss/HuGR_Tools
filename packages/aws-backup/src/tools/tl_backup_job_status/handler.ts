import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsBackupProvider } from "../../adapter/client.js";
import type { BackupJobStatusParams } from "./schema.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";
import {
  ListBackupJobsCommand,
  type BackupJobState,
} from "@aws-sdk/client-backup";

export const backupJobStatusHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<AwsBackupProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as BackupJobStatusParams;

  const listParams: { ByState?: BackupJobState; ByResourceType?: string; MaxResults?: number } = {
    MaxResults: params.limit ?? 20,
  };
  if (params.state_filter) {
    listParams.ByState = params.state_filter as BackupJobState;
  }
  if (params.resource_type) {
    listParams.ByResourceType = params.resource_type;
  }

  const response = await ctx.provider.backup.send(new ListBackupJobsCommand(listParams));
  const jobs = response.BackupJobs ?? [];

  if (jobs.length === 0) {
    throw noDataError("backup jobs", params.state_filter ? `state=${params.state_filter}` : "this account/region");
  }

  // Status distribution
  const stateCounts: Record<string, number> = {};
  const resourceTypeCounts: Record<string, number> = {};
  let totalSizeBytes = 0;
  const failedJobs: Array<{ id: string; resource: string; message: string }> = [];

  for (const j of jobs) {
    const s = j.State ?? "unknown";
    stateCounts[s] = (stateCounts[s] ?? 0) + 1;
    const rt = j.ResourceType ?? "unknown";
    resourceTypeCounts[rt] = (resourceTypeCounts[rt] ?? 0) + 1;
    totalSizeBytes += j.BackupSizeInBytes ?? 0;

    if (s === "FAILED" || s === "EXPIRED" || s === "ABORTED") {
      failedJobs.push({
        id: j.BackupJobId ?? "",
        resource: sanitizeForOutput(j.ResourceArn ?? ""),
        message: sanitizeForOutput(j.StatusMessage ?? "No details"),
      });
    }
  }

  const sections: string[] = [];
  sections.push(`## AWS Backup Jobs (${jobs.length})`);
  sections.push("");

  sections.push("State Distribution:");
  for (const [s, count] of Object.entries(stateCounts).sort((a, b) => b[1] - a[1])) {
    sections.push(`  ${s}: ${count}`);
  }
  sections.push("");

  sections.push("Resource Type Distribution:");
  for (const [rt, count] of Object.entries(resourceTypeCounts).sort((a, b) => b[1] - a[1])) {
    sections.push(`  ${rt}: ${count}`);
  }
  sections.push("");

  // Total size
  const totalSizeGB = (totalSizeBytes / (1024 * 1024 * 1024)).toFixed(2);
  sections.push(`Total Backup Size: ${totalSizeGB} GB`);
  sections.push("");

  // Failed job triage
  if (failedJobs.length > 0) {
    sections.push("## Failed/Aborted Job Triage");
    for (const fj of failedJobs.slice(0, 5)) {
      sections.push(`  Job ${sanitizeForOutput(fj.id).slice(0, 20)}: ${fj.resource.slice(0, 60)}`);
      sections.push(`    Reason: ${fj.message}`);
    }
    if (failedJobs.length > 5) {
      sections.push(`  ... and ${failedJobs.length - 5} more failed jobs`);
    }
    sections.push("");
  }

  // Jobs table
  const maxResults = getMaxResults("concise");
  const shown = jobs.slice(0, maxResults);

  const headers = ["JobID", "State", "ResourceType", "SizeMB", "Created"];
  const rows = shown.map((j) => ({
    JobID: sanitizeForOutput(j.BackupJobId ?? "").slice(0, 20),
    State: sanitizeForOutput(j.State ?? "unknown"),
    ResourceType: sanitizeForOutput(j.ResourceType ?? ""),
    SizeMB: `${((j.BackupSizeInBytes ?? 0) / (1024 * 1024)).toFixed(0)}`,
    Created: sanitizeForOutput(j.CreationDate?.toISOString().slice(0, 19) ?? ""),
  }));

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, jobs.length, shown.length, 0);

  const failedCount = (stateCounts["FAILED"] ?? 0) + (stateCounts["EXPIRED"] ?? 0) + (stateCounts["ABORTED"] ?? 0);

  return {
    content: trimmed,
    hints: [
      ...(failedCount > 0 ? [`${failedCount} failed/expired/aborted job(s). Use state_filter='FAILED' for triage.`] : []),
      "Use tl_backup_plan_compliance to check backup plan configurations",
      "Use tl_recovery_point_audit to verify recovery points from completed jobs",
    ],
    pagination,
  };
};
