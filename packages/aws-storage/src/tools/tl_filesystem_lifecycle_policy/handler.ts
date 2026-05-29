import type { ToolContext } from "@hugr/kernel/tool";
import type { ToolResult } from "../../types/index.js";
import type { FilesystemLifecyclePolicyParams } from "./schema.js";
import type { EFSProvider } from "../../adapter/client.js";
import { validateRequiredString } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { DescribeLifecycleConfigurationCommand } from "@aws-sdk/client-efs";

export const filesystemLifecyclePolicyHandler = async (
  params: FilesystemLifecyclePolicyParams,
  ctx: ToolContext<EFSProvider>,
): Promise<ToolResult> => {
  const p = params as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "file_system_id");

  const response = await ctx.provider.efs.send(new DescribeLifecycleConfigurationCommand({
    FileSystemId: params.file_system_id,
  }));

  const policies = response.LifecyclePolicies ?? [];

  let transitionToIA = "Not configured";
  let transitionToPrimary = "Not configured";
  let transitionToArchive = "Not configured";

  for (const policy of policies) {
    if (policy.TransitionToIA) {
      transitionToIA = policy.TransitionToIA;
    }
    if (policy.TransitionToPrimaryStorageClass) {
      transitionToPrimary = policy.TransitionToPrimaryStorageClass;
    }
    if (policy.TransitionToArchive) {
      transitionToArchive = policy.TransitionToArchive;
    }
  }

  const sections: string[] = [];
  sections.push(`## Lifecycle Policy for ${sanitizeForOutput(params.file_system_id)}`);
  sections.push("");
  sections.push(`Transition to Infrequent Access (IA): ${sanitizeForOutput(transitionToIA)}`);
  sections.push(`Transition to Primary Storage: ${sanitizeForOutput(transitionToPrimary)}`);
  sections.push(`Transition to Archive: ${sanitizeForOutput(transitionToArchive)}`);
  sections.push("");

  if (policies.length === 0) {
    sections.push("WARNING: No lifecycle policies configured. All data remains in Standard storage class.");
    sections.push("Consider enabling IA transition for cost savings on infrequently accessed files.");
  } else {
    sections.push(`Active policies: ${policies.length}`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

  const noIA = transitionToIA === "Not configured";
  const hints: string[] = [
    "IA storage class is up to 92% lower cost than Standard",
    "Archive storage class provides additional savings for rarely accessed data",
    "Use tl_filesystem_inventory to see file system sizes and plan cost optimization",
    ...(noIA ? ["RECOMMENDATION: Enable transition to IA for files not accessed after 30 days"] : []),
  ];

  return { content: trimmed, hints, pagination };
};
