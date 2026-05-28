import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsMessagingProvider } from "../../adapter/client.js";
import type { WorkflowExecutionTriageParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { validateRequiredString } from "../../formatter/errors.js";
import { ListExecutionsCommand } from "@aws-sdk/client-sfn";

export const workflowExecutionTriageHandler: (params: unknown, ctx: ToolContext<AwsMessagingProvider>) => Promise<ToolResult> = async (rawParams, ctx) => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "state_machine_arn");
  const params = rawParams as unknown as WorkflowExecutionTriageParams;
  const resp = await ctx.provider.sfn.send(new ListExecutionsCommand({ stateMachineArn: params.state_machine_arn, statusFilter: "FAILED" }));
  const execs = resp.executions ?? [];
  const sections: string[] = [];
  sections.push(`## Workflow Execution Triage (${execs.length} failed)`);
  for (const ex of execs.slice(0, 20)) {
    const name = sanitizeForOutput(ex.name ?? "");
    const status = sanitizeForOutput(ex.status ?? "");
    sections.push(`  ${name}: ${status}`);
  }
  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_sfn_execution_timeline for full execution timeline"], pagination };
};
