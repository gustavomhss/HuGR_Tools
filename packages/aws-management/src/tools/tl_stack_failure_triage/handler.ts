import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsManagementProvider } from "../../adapter/client.js";
import type { StackFailureTriageParams } from "./schema.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import {
  ListStacksCommand,
  DescribeStackEventsCommand,
  ListStackResourcesCommand,
  type StackStatus,
} from "@aws-sdk/client-cloudformation";

const FAILED_STATUSES: StackStatus[] = [
  "CREATE_FAILED",
  "ROLLBACK_COMPLETE",
  "ROLLBACK_FAILED",
  "UPDATE_ROLLBACK_COMPLETE",
  "UPDATE_ROLLBACK_FAILED",
  "DELETE_FAILED",
  "UPDATE_FAILED",
];

export const stackFailureTriageHandler = async (rawParams: StackFailureTriageParams, ctx: ToolContext<AwsManagementProvider>): Promise<ToolResult> => {
  const params = rawParams;
  const maxItems = params.limit ?? 10;

  let stackNames: string[] = [];

  if (params.stack_name) {
    stackNames = [params.stack_name];
  } else {
    // Find all failed stacks
    const listResp = await ctx.provider.cloudformation.send(
      new ListStacksCommand({ StackStatusFilter: FAILED_STATUSES }),
    );
    const summaries = listResp.StackSummaries ?? [];
    if (summaries.length === 0) {
      throw noDataError("failed stacks", "this account/region");
    }
    stackNames = summaries
      .slice(0, maxItems)
      .map((s) => s.StackName)
      .filter((n): n is string => !!n);
  }

  if (stackNames.length === 0) {
    throw noDataError("failed stacks", "this account/region");
  }

  const sections: string[] = [];
  sections.push(`## Stack Failure Triage (${stackNames.length} stack${stackNames.length > 1 ? "s" : ""})`);

  // Process each failed stack
  for (const stackName of stackNames) {
    const safeName = sanitizeForOutput(stackName);
    sections.push("");
    sections.push(`### ${safeName}`);

    // Get stack events (most recent first) to find failure reason
    const [eventsResult, resourcesResult] = await Promise.allSettled([
      ctx.provider.cloudformation.send(
        new DescribeStackEventsCommand({ StackName: stackName }),
      ),
      ctx.provider.cloudformation.send(
        new ListStackResourcesCommand({ StackName: stackName }),
      ),
    ]);

    // Extract failure events
    if (eventsResult.status === "fulfilled") {
      const events = eventsResult.value.StackEvents ?? [];
      const failureEvents = events.filter(
        (e) =>
          e.ResourceStatusReason &&
          (e.ResourceStatus?.includes("FAILED") || e.ResourceStatus?.includes("ROLLBACK")),
      );

      if (failureEvents.length > 0) {
        sections.push("");
        sections.push("Failure Events (most recent first):");
        for (const evt of failureEvents.slice(0, 10)) {
          const ts = evt.Timestamp?.toISOString().slice(0, 19) ?? "";
          const logicalId = sanitizeForOutput(evt.LogicalResourceId ?? "");
          const status = sanitizeForOutput(evt.ResourceStatus ?? "");
          const reason = sanitizeForOutput((evt.ResourceStatusReason ?? "").slice(0, 150));
          sections.push(`  [${ts}] ${logicalId} ${status}`);
          sections.push(`    Reason: ${reason}`);
        }

        // Extract root cause (first failure event chronologically)
        const rootCause = failureEvents[failureEvents.length - 1];
        if (rootCause) {
          sections.push("");
          sections.push("Root Cause (earliest failure):");
          sections.push(`  Resource: ${sanitizeForOutput(rootCause.LogicalResourceId ?? "")}`);
          sections.push(`  Type: ${sanitizeForOutput(rootCause.ResourceType ?? "")}`);
          sections.push(`  Reason: ${sanitizeForOutput((rootCause.ResourceStatusReason ?? "").slice(0, 200))}`);
        }
      } else {
        sections.push("  No failure events found in recent history");
      }
    } else {
      sections.push(`  Could not retrieve events: ${sanitizeForOutput(String((eventsResult.reason as Error)?.message ?? "unknown error").slice(0, 100))}`);
    }

    // Show failed resources
    if (resourcesResult.status === "fulfilled") {
      const resources = resourcesResult.value.StackResourceSummaries ?? [];
      const failed = resources.filter((r) => r.ResourceStatus?.includes("FAILED"));

      if (failed.length > 0) {
        sections.push("");
        sections.push("Failed Resources:");
        for (const r of failed) {
          sections.push(`  ${sanitizeForOutput(r.LogicalResourceId ?? "")} (${sanitizeForOutput(r.ResourceType ?? "")})`);
          sections.push(`    Status: ${sanitizeForOutput(r.ResourceStatus ?? "")}`);
          if (r.ResourceStatusReason) {
            sections.push(`    Reason: ${sanitizeForOutput(r.ResourceStatusReason.slice(0, 150))}`);
          }
        }
      }
    }
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, stackNames.length, stackNames.length, 0);

  const hints: string[] = [
    "Use tl_stack_resource_audit to see all resources (including healthy ones)",
    "Use tl_changeset_review to check pending changes before re-deploying",
    "Common fixes: check IAM permissions, resource quotas, and parameter values",
  ];

  return { content: trimmed, hints, pagination };
};
