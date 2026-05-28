import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsManagementProvider } from "../../adapter/client.js";
import type { StackResourceAuditParams } from "./schema.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";
import { ListStackResourcesCommand } from "@aws-sdk/client-cloudformation";

export const stackResourceAuditHandler = async (rawParams: StackResourceAuditParams, ctx: ToolContext<AwsManagementProvider>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "stack_name");
  const params = rawParams;

  const stackName = params.stack_name;

  // Paginate through all resources
  let nextToken: string | undefined;
  const allResources: Array<{
    LogicalResourceId?: string;
    PhysicalResourceId?: string;
    ResourceType?: string;
    ResourceStatus?: string;
    LastUpdatedTimestamp?: Date;
    DriftInformation?: { StackResourceDriftStatus?: string };
  }> = [];

  do {
    const resp = await ctx.provider.cloudformation.send(
      new ListStackResourcesCommand({
        StackName: stackName,
        NextToken: nextToken,
      }),
    );
    const summaries = resp.StackResourceSummaries ?? [];
    allResources.push(...summaries);
    nextToken = resp.NextToken;
  } while (nextToken && allResources.length < 500);

  if (allResources.length === 0) {
    throw noDataError(stackName, "stack resources");
  }

  // Resource type distribution
  const typeCounts: Record<string, number> = {};
  const statusCounts: Record<string, number> = {};
  let driftedCount = 0;
  let failedCount = 0;

  for (const r of allResources) {
    const type = r.ResourceType ?? "unknown";
    typeCounts[type] = (typeCounts[type] ?? 0) + 1;

    const status = r.ResourceStatus ?? "unknown";
    statusCounts[status] = (statusCounts[status] ?? 0) + 1;

    if (r.DriftInformation?.StackResourceDriftStatus === "MODIFIED" ||
        r.DriftInformation?.StackResourceDriftStatus === "DELETED") {
      driftedCount++;
    }

    if (status.includes("FAILED")) {
      failedCount++;
    }
  }

  const sections: string[] = [];
  sections.push(`## Stack Resources: ${sanitizeForOutput(stackName)} (${allResources.length} resources)`);
  sections.push("");

  // Health summary
  if (failedCount > 0) {
    sections.push(`ALERT: ${failedCount} resources in FAILED state`);
  }
  if (driftedCount > 0) {
    sections.push(`WARNING: ${driftedCount} resources have drifted`);
  }
  sections.push("");

  // Type distribution
  sections.push("Resource Type Distribution:");
  for (const [type, count] of Object.entries(typeCounts).sort((a, b) => b[1] - a[1])) {
    sections.push(`  ${type}: ${count}`);
  }
  sections.push("");

  // Status distribution
  sections.push("Status Distribution:");
  for (const [status, count] of Object.entries(statusCounts).sort((a, b) => b[1] - a[1])) {
    sections.push(`  ${status}: ${count}`);
  }
  sections.push("");

  // Resources table
  const maxResults = getMaxResults("concise");
  // Prioritize: failed first, then drifted, then rest
  const sorted = [...allResources].sort((a, b) => {
    const aFailed = (a.ResourceStatus ?? "").includes("FAILED") ? 0 : 1;
    const bFailed = (b.ResourceStatus ?? "").includes("FAILED") ? 0 : 1;
    if (aFailed !== bFailed) return aFailed - bFailed;

    const aDrifted = a.DriftInformation?.StackResourceDriftStatus === "MODIFIED" ? 0 : 1;
    const bDrifted = b.DriftInformation?.StackResourceDriftStatus === "MODIFIED" ? 0 : 1;
    return aDrifted - bDrifted;
  });

  const shown = sorted.slice(0, maxResults);

  const headers = ["LogicalId", "Type", "Status", "Drift", "PhysicalId"];
  const rows = shown.map((r) => ({
    LogicalId: sanitizeForOutput(r.LogicalResourceId ?? ""),
    Type: sanitizeForOutput((r.ResourceType ?? "").replace("AWS::", "")),
    Status: sanitizeForOutput(r.ResourceStatus ?? ""),
    Drift: sanitizeForOutput(r.DriftInformation?.StackResourceDriftStatus ?? "N/A"),
    PhysicalId: sanitizeForOutput((r.PhysicalResourceId ?? "").slice(0, 40)),
  }));

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, allResources.length, shown.length, 0);

  const hints: string[] = [
    "Use tl_stack_drift_detection to initiate a fresh drift check",
    ...(failedCount > 0 ? ["Use tl_stack_failure_triage to investigate failed resources"] : []),
    "Use tl_changeset_review to preview pending changes before updating",
  ];

  return { content: trimmed, hints, pagination };
};
