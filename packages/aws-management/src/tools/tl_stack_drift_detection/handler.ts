import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsManagementProvider } from "../../adapter/client.js";
import type { StackDriftDetectionParams } from "./schema.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import {
  DetectStackDriftCommand,
  DescribeStackDriftDetectionStatusCommand,
  DescribeStackResourceDriftsCommand,
} from "@aws-sdk/client-cloudformation";

const POLL_INTERVAL_MS = 2_000;
const MAX_POLLS = 15;

export const stackDriftDetectionHandler = async (rawParams: StackDriftDetectionParams, ctx: ToolContext<AwsManagementProvider>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "stack_name");
  const params = rawParams;

  const stackName = params.stack_name;

  // Initiate drift detection
  const detectResp = await ctx.provider.cloudformation.send(
    new DetectStackDriftCommand({ StackName: stackName }),
  );
  const detectionId = detectResp.StackDriftDetectionId;
  if (!detectionId) {
    throw noDataError(stackName, "drift detection initiation");
  }

  // Poll for completion
  let status = "DETECTION_IN_PROGRESS";
  let driftStatus = "NOT_CHECKED";
  let driftedCount = 0;
  let timestamp = "";

  for (let i = 0; i < MAX_POLLS; i++) {
    const statusResp = await ctx.provider.cloudformation.send(
      new DescribeStackDriftDetectionStatusCommand({
        StackDriftDetectionId: detectionId,
      }),
    );
    status = statusResp.DetectionStatus ?? "DETECTION_IN_PROGRESS";
    driftStatus = statusResp.StackDriftStatus ?? "NOT_CHECKED";
    driftedCount = statusResp.DriftedStackResourceCount ?? 0;
    timestamp = statusResp.Timestamp?.toISOString() ?? "";

    if (status !== "DETECTION_IN_PROGRESS") break;
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }

  const sections: string[] = [];
  sections.push(`## Drift Detection: ${sanitizeForOutput(stackName)}`);
  sections.push("");
  sections.push(`Detection Status: ${sanitizeForOutput(status)}`);
  sections.push(`Drift Status: ${sanitizeForOutput(driftStatus)}`);
  sections.push(`Drifted Resources: ${driftedCount}`);
  if (timestamp) sections.push(`Timestamp: ${sanitizeForOutput(timestamp.slice(0, 19))}`);

  // If drifted, get resource-level details
  if (driftStatus === "DRIFTED" && driftedCount > 0) {
    const driftsResp = await ctx.provider.cloudformation.send(
      new DescribeStackResourceDriftsCommand({
        StackName: stackName,
        StackResourceDriftStatusFilters: ["MODIFIED", "DELETED"],
      }),
    );
    const drifts = driftsResp.StackResourceDrifts ?? [];

    if (drifts.length > 0) {
      sections.push("");
      sections.push("## Drifted Resources");

      const headers = ["LogicalId", "Type", "DriftStatus", "PropertyDiffs"];
      const rows = drifts.map((d) => ({
        LogicalId: sanitizeForOutput(d.LogicalResourceId ?? ""),
        Type: sanitizeForOutput(d.ResourceType ?? ""),
        DriftStatus: sanitizeForOutput(d.StackResourceDriftStatus ?? ""),
        PropertyDiffs: `${d.PropertyDifferences?.length ?? 0}`,
      }));

      sections.push(formatCSV(headers, rows));

      // Property-level details for first 5 drifted resources
      const detailed = drifts.slice(0, 5);
      for (const d of detailed) {
        if (d.PropertyDifferences && d.PropertyDifferences.length > 0) {
          sections.push("");
          sections.push(`### ${sanitizeForOutput(d.LogicalResourceId ?? "")}`);
          for (const pd of d.PropertyDifferences) {
            sections.push(`  ${sanitizeForOutput(pd.PropertyPath ?? "")}: ${sanitizeForOutput(pd.DifferenceType ?? "")}`);
            sections.push(`    Expected: ${sanitizeForOutput(String(pd.ExpectedValue ?? "").slice(0, 80))}`);
            sections.push(`    Actual:   ${sanitizeForOutput(String(pd.ActualValue ?? "").slice(0, 80))}`);
          }
        }
      }
    }
  }

  if (status === "DETECTION_IN_PROGRESS") {
    sections.push("");
    sections.push("NOTE: Detection still in progress. Re-run this tool in 30 seconds for complete results.");
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

  const hints: string[] = [
    "Use tl_stack_resource_audit to see all resources in this stack",
    ...(driftStatus === "DRIFTED" ? ["Consider running a stack update to remediate drift"] : []),
    ...(driftStatus === "IN_SYNC" ? ["Stack is in sync — no manual remediation needed"] : []),
  ];

  return { content: trimmed, hints, pagination };
};
