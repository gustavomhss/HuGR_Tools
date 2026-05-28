import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsManagementProvider } from "../../adapter/client.js";
import type { ChangesetReviewParams } from "./schema.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import {
  ListChangeSetsCommand,
  DescribeChangeSetCommand,
} from "@aws-sdk/client-cloudformation";

export const changesetReviewHandler = async (rawParams: ChangesetReviewParams, ctx: ToolContext<AwsManagementProvider>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "stack_name");
  const params = rawParams;

  const stackName = params.stack_name;
  const sections: string[] = [];

  if (params.changeset_name) {
    // Describe a specific changeset in detail
    const descResp = await ctx.provider.cloudformation.send(
      new DescribeChangeSetCommand({
        StackName: stackName,
        ChangeSetName: params.changeset_name,
      }),
    );

    const csName = sanitizeForOutput(descResp.ChangeSetName ?? params.changeset_name);
    const csStatus = sanitizeForOutput(descResp.Status ?? "");
    const execStatus = sanitizeForOutput(descResp.ExecutionStatus ?? "");
    const description = sanitizeForOutput(descResp.Description ?? "");
    const changes = descResp.Changes ?? [];

    sections.push(`## Changeset: ${csName}`);
    sections.push(`Stack: ${sanitizeForOutput(stackName)}`);
    sections.push(`Status: ${csStatus} | Execution: ${execStatus}`);
    if (description) sections.push(`Description: ${description}`);
    sections.push(`Changes: ${changes.length}`);

    if (descResp.StatusReason) {
      sections.push(`Status Reason: ${sanitizeForOutput(descResp.StatusReason.slice(0, 150))}`);
    }

    // Categorize changes by action
    let addCount = 0;
    let modifyCount = 0;
    let removeCount = 0;
    let replaceCount = 0;

    for (const c of changes) {
      const action = c.ResourceChange?.Action ?? "";
      if (action === "Add") addCount++;
      else if (action === "Modify") modifyCount++;
      else if (action === "Remove") removeCount++;
      if (c.ResourceChange?.Replacement === "True" || c.ResourceChange?.Replacement === "Conditional") {
        replaceCount++;
      }
    }

    sections.push("");
    sections.push("Change Summary:");
    sections.push(`  Add: ${addCount} | Modify: ${modifyCount} | Remove: ${removeCount}`);
    if (replaceCount > 0) {
      sections.push(`  REPLACEMENTS: ${replaceCount} (resources will be recreated!)`);
    }

    if (changes.length > 0) {
      sections.push("");
      sections.push("## Changes");

      const headers = ["Action", "LogicalId", "Type", "Replacement", "Scope"];
      const rows = changes.map((c) => {
        const rc = c.ResourceChange;
        return {
          Action: sanitizeForOutput(rc?.Action ?? ""),
          LogicalId: sanitizeForOutput(rc?.LogicalResourceId ?? ""),
          Type: sanitizeForOutput((rc?.ResourceType ?? "").replace("AWS::", "")),
          Replacement: sanitizeForOutput(rc?.Replacement ?? "False"),
          Scope: (rc?.Scope ?? []).map((s) => sanitizeForOutput(s)).join("+"),
        };
      });

      sections.push(formatCSV(headers, rows));
    }
  } else {
    // List all changesets for the stack
    const listResp = await ctx.provider.cloudformation.send(
      new ListChangeSetsCommand({ StackName: stackName }),
    );
    const changesets = listResp.Summaries ?? [];

    if (changesets.length === 0) {
      throw noDataError("changesets", `stack ${stackName}`);
    }

    sections.push(`## Changesets for ${sanitizeForOutput(stackName)} (${changesets.length})`);
    sections.push("");

    const headers = ["Name", "Status", "Execution", "Created", "Description"];
    const rows = changesets.map((cs) => ({
      Name: sanitizeForOutput(cs.ChangeSetName ?? ""),
      Status: sanitizeForOutput(cs.Status ?? ""),
      Execution: sanitizeForOutput(cs.ExecutionStatus ?? ""),
      Created: sanitizeForOutput(cs.CreationTime?.toISOString().slice(0, 19) ?? ""),
      Description: sanitizeForOutput((cs.Description ?? "").slice(0, 60)),
    }));

    sections.push(formatCSV(headers, rows));
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

  const hints: string[] = [
    ...(params.changeset_name
      ? ["Review changes carefully before executing — replacements will recreate resources"]
      : ["Use changeset_name parameter to inspect a specific changeset in detail"]),
    "Use tl_stack_resource_audit to see current resource state",
  ];

  return { content: trimmed, hints, pagination };
};
