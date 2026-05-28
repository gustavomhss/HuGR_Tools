import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsMessagingProvider } from "../../adapter/client.js";
import type { SfnExecutionTimelineParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { validateRequiredString } from "../../formatter/errors.js";
import { ListExecutionsCommand, DescribeExecutionCommand } from "@aws-sdk/client-sfn";

export const sfnExecutionTimelineHandler: (params: unknown, ctx: ToolContext<AwsMessagingProvider>) => Promise<ToolResult> = async (rawParams, ctx) => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "state_machine_arn");
  const params = rawParams as unknown as SfnExecutionTimelineParams;

  const execsResp = await ctx.provider.sfn.send(
    new ListExecutionsCommand({ stateMachineArn: params.state_machine_arn, maxResults: 20 }),
  );
  const execs = execsResp.executions ?? [];

  const sections: string[] = [];
  sections.push(`## Step Functions Execution Timeline (${execs.length})`);

  for (const exec of execs.slice(0, 10)) {
    const name = sanitizeForOutput(exec.name ?? "");
    const status = sanitizeForOutput(exec.status ?? "");
    const start = exec.startDate ? exec.startDate.toISOString().slice(0, 19) : "?";
    const stop = exec.stopDate ? exec.stopDate.toISOString().slice(0, 19) : "running";

    const detail = await ctx.provider.sfn.send(
      new DescribeExecutionCommand({ executionArn: exec.executionArn! }),
    );
    const durationMs = detail.stopDate && detail.startDate
      ? detail.stopDate.getTime() - detail.startDate.getTime()
      : 0;

    sections.push(`  ${name}: ${status} (${start} -> ${stop}, ${(durationMs / 1000).toFixed(1)}s)`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_workflow_execution_triage for failed execution analysis"], pagination };
};
