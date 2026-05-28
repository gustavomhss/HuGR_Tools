import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsManagementProvider } from "../../adapter/client.js";
import type { StackInventoryParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import {
  ListStacksCommand,
  DescribeStacksCommand,
  type StackStatus,
} from "@aws-sdk/client-cloudformation";

export const stackInventoryHandler = async (rawParams: StackInventoryParams, ctx: ToolContext<AwsManagementProvider>): Promise<ToolResult> => {
  const params = rawParams;
  const maxItems = params.limit ?? 50;

  // ListStacks returns summary info including deleted stacks
  const statusFilter = params.status_filter
    ? [params.status_filter as StackStatus]
    : undefined;

  const listResp = await ctx.provider.cloudformation.send(
    new ListStacksCommand({ StackStatusFilter: statusFilter }),
  );
  let summaries = listResp.StackSummaries ?? [];

  if (summaries.length === 0) {
    throw noDataError("stacks", params.status_filter ? `status=${params.status_filter}` : "this account/region");
  }

  // Trim to limit
  summaries = summaries.slice(0, maxItems);

  // Get detailed info for the first batch (up to 20 for DescribeStacks)
  const detailBatch = summaries.slice(0, 20);
  const detailNames = detailBatch
    .map((s) => s.StackName)
    .filter((n): n is string => !!n);

  let detailMap = new Map<string, { driftStatus: string; description: string }>();
  if (detailNames.length > 0) {
    // DescribeStacks only takes one name at a time for non-wildcard, so batch individually
    const descResults = await Promise.allSettled(
      detailNames.map((name) =>
        ctx.provider.cloudformation.send(new DescribeStacksCommand({ StackName: name })),
      ),
    );

    for (const r of descResults) {
      if (r.status === "fulfilled") {
        const stack = r.value.Stacks?.[0];
        if (stack?.StackName) {
          detailMap.set(stack.StackName, {
            driftStatus: stack.DriftInformation?.StackDriftStatus ?? "NOT_CHECKED",
            description: stack.Description ?? "",
          });
        }
      }
    }
  }

  // Status distribution
  const statusCounts: Record<string, number> = {};
  for (const s of summaries) {
    const st = s.StackStatus ?? "UNKNOWN";
    statusCounts[st] = (statusCounts[st] ?? 0) + 1;
  }

  const sections: string[] = [];
  sections.push(`## CloudFormation Stacks (${summaries.length})`);
  sections.push("");

  // Status distribution
  sections.push("Status Distribution:");
  for (const [st, count] of Object.entries(statusCounts).sort((a, b) => b[1] - a[1])) {
    sections.push(`  ${st}: ${count}`);
  }
  sections.push("");

  // Stacks table
  const maxResults = getMaxResults("concise");
  const shown = summaries.slice(0, maxResults);

  const headers = ["Name", "Status", "Created", "Updated", "Drift", "Description"];
  const rows = shown.map((s) => {
    const name = s.StackName ?? "";
    const detail = detailMap.get(name);
    return {
      Name: sanitizeForOutput(name),
      Status: sanitizeForOutput(s.StackStatus ?? ""),
      Created: sanitizeForOutput(s.CreationTime?.toISOString().slice(0, 10) ?? ""),
      Updated: sanitizeForOutput(s.LastUpdatedTime?.toISOString().slice(0, 10) ?? "N/A"),
      Drift: sanitizeForOutput(detail?.driftStatus ?? "N/A"),
      Description: sanitizeForOutput((detail?.description ?? s.TemplateDescription ?? "").slice(0, 60)),
    };
  });

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, summaries.length, shown.length, 0);

  const hints: string[] = [
    "Use tl_stack_drift_detection to check for configuration drift",
    "Use tl_stack_resource_audit to inspect resources in a specific stack",
    "Use tl_stack_failure_triage to investigate failed stacks",
  ];

  return { content: trimmed, hints, pagination };
};
