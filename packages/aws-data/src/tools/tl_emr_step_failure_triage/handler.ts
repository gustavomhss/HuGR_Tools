import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsDataProvider } from "../../adapter/client.js";
import type { EmrStepFailureTriageParams } from "./schema.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import {
  ListStepsCommand,
  DescribeClusterCommand,
} from "@aws-sdk/client-emr";

export const emrStepFailureTriageHandler = async (rawParams: EmrStepFailureTriageParams, ctx: ToolContext<AwsDataProvider>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "cluster_id");
  const params = rawParams;

  // Fetch cluster info and steps in parallel
  const [rCluster, rSteps] = await Promise.allSettled([
    ctx.provider.emr.send(new DescribeClusterCommand({ ClusterId: params.cluster_id })),
    ctx.provider.emr.send(new ListStepsCommand({ ClusterId: params.cluster_id })),
  ]);

  if (rSteps.status === "rejected") {
    const err = rSteps.reason as Error;
    if (err.name === "InvalidRequestException" || err.message?.includes("not valid")) {
      throw noDataError(params.cluster_id, "EMR clusters");
    }
    throw err;
  }

  const allSteps = rSteps.value.Steps ?? [];

  if (allSteps.length === 0) {
    throw noDataError("steps", `cluster=${params.cluster_id}`);
  }

  const sections: string[] = [];

  // Cluster info
  if (rCluster.status === "fulfilled" && rCluster.value.Cluster) {
    const cluster = rCluster.value.Cluster;
    sections.push(`## Cluster: ${sanitizeForOutput(cluster.Name ?? params.cluster_id)} (${sanitizeForOutput(params.cluster_id)})`);
    sections.push(`Release: ${sanitizeForOutput(cluster.ReleaseLabel ?? "N/A")} | State: ${sanitizeForOutput(cluster.Status?.State ?? "UNKNOWN")}`);
  } else {
    sections.push(`## Cluster: ${sanitizeForOutput(params.cluster_id)}`);
  }
  sections.push("");

  // Step state distribution
  const stateCounts: Record<string, number> = {};
  for (const s of allSteps) {
    const state = s.Status?.State ?? "UNKNOWN";
    stateCounts[state] = (stateCounts[state] ?? 0) + 1;
  }

  sections.push(`Step Summary (${allSteps.length} total):`);
  for (const [state, count] of Object.entries(stateCounts).sort((a, b) => b[1] - a[1])) {
    sections.push(`  ${state}: ${count}`);
  }
  sections.push("");

  // Filter to failed steps first, then all
  const failedSteps = allSteps.filter(s => s.Status?.State === "FAILED" || s.Status?.State === "CANCELLED");
  const maxItems = params.limit ?? 20;

  if (failedSteps.length > 0) {
    sections.push(`## Failed/Cancelled Steps (${failedSteps.length})`);
    sections.push("");

    // Error pattern analysis
    const errorPatterns: Record<string, number> = {};
    for (const step of failedSteps) {
      const reason = step.Status?.FailureDetails?.Reason ?? step.Status?.StateChangeReason?.Message ?? "unknown";
      const pattern = reason.slice(0, 80);
      errorPatterns[pattern] = (errorPatterns[pattern] ?? 0) + 1;
    }

    if (Object.keys(errorPatterns).length > 0) {
      sections.push("Error Pattern Analysis:");
      for (const [pattern, count] of Object.entries(errorPatterns).sort((a, b) => b[1] - a[1])) {
        sections.push(`  [${count}x] ${sanitizeForOutput(pattern)}`);
      }
      sections.push("");
    }

    const shown = failedSteps.slice(0, maxItems);
    const headers = ["StepId", "Name", "State", "ActionOnFailure", "CreatedAt", "FailureReason"];
    const rows = shown.map(s => {
      const reason = s.Status?.FailureDetails?.Reason ?? s.Status?.StateChangeReason?.Message ?? "N/A";
      return {
        StepId: sanitizeForOutput((s.Id ?? "").slice(0, 12)),
        Name: sanitizeForOutput((s.Name ?? "").slice(0, 30)),
        State: sanitizeForOutput(s.Status?.State ?? "UNKNOWN"),
        ActionOnFailure: sanitizeForOutput(s.ActionOnFailure ?? "N/A"),
        CreatedAt: sanitizeForOutput(s.Status?.Timeline?.CreationDateTime?.toISOString?.() ?? "N/A").slice(0, 16),
        FailureReason: sanitizeForOutput(reason.slice(0, 60)),
      };
    });

    sections.push(formatCSV(headers, rows));
  } else {
    sections.push("No failed or cancelled steps found.");
  }

  // All steps summary table
  sections.push("");
  sections.push("## All Steps");
  sections.push("");

  const allShown = allSteps.slice(0, maxItems);
  const allHeaders = ["StepId", "Name", "State", "ActionOnFailure", "CreatedAt"];
  const allRows = allShown.map(s => ({
    StepId: sanitizeForOutput((s.Id ?? "").slice(0, 12)),
    Name: sanitizeForOutput((s.Name ?? "").slice(0, 30)),
    State: sanitizeForOutput(s.Status?.State ?? "UNKNOWN"),
    ActionOnFailure: sanitizeForOutput(s.ActionOnFailure ?? "N/A"),
    CreatedAt: sanitizeForOutput(s.Status?.Timeline?.CreationDateTime?.toISOString?.() ?? "N/A").slice(0, 16),
  }));

  sections.push(formatCSV(allHeaders, allRows));

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, allSteps.length, allShown.length, 0);

  const failCount = failedSteps.length;
  const hints: string[] = [
    "Check CloudWatch Logs for full step execution logs (stderr/stdout)",
    "Use tl_emr_cluster_health for cluster-level overview",
    "Use tl_emr_instance_fleet_status to check if cluster had enough capacity",
    ...(failCount > 0 ? [`${failCount} step(s) failed — check FailureDetails and CloudWatch for root cause`] : []),
    ...(failedSteps.some(s => s.ActionOnFailure === "TERMINATE_CLUSTER") ? ["WARNING: Some failed steps triggered cluster termination"] : []),
  ];

  return { content: trimmed, hints, pagination };
};
