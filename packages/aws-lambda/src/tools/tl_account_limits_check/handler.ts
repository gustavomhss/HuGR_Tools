import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { LambdaProvider } from "../../adapter/client.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { GetAccountSettingsCommand } from "@aws-sdk/client-lambda";

export const accountLimitsCheckHandler = async (
  _params: Record<string, unknown>,
  ctx: ToolContext<LambdaProvider>,
): Promise<ToolResult> => {
  const response = await ctx.provider.lambda.send(new GetAccountSettingsCommand({}));

  const limit = response.AccountLimit;
  const usage = response.AccountUsage;

  const totalCodeLimit = limit?.TotalCodeSize ?? 0;
  const totalCodeUsed = usage?.TotalCodeSize ?? 0;
  const codeUsagePct = totalCodeLimit > 0 ? ((totalCodeUsed / totalCodeLimit) * 100).toFixed(1) : "N/A";

  const concLimit = limit?.ConcurrentExecutions ?? 0;
  const unreserved = limit?.UnreservedConcurrentExecutions ?? 0;

  const sections: string[] = [];
  sections.push("## Lambda Account Limits & Usage");
  sections.push("");

  sections.push("### Concurrency");
  sections.push(`Total Concurrent Executions: ${concLimit}`);
  sections.push(`Unreserved Concurrent Executions: ${unreserved}`);
  sections.push("");

  sections.push("### Code Storage");
  sections.push(`Total Code Size Limit: ${(totalCodeLimit / (1024 * 1024 * 1024)).toFixed(2)}GB`);
  sections.push(`Total Code Size Used: ${(totalCodeUsed / (1024 * 1024 * 1024)).toFixed(2)}GB (${codeUsagePct}%)`);
  sections.push(`Max Zip Size (per function): ${((limit?.CodeSizeZipped ?? 0) / (1024 * 1024)).toFixed(0)}MB`);
  sections.push(`Max Unzipped Size (per function): ${((limit?.CodeSizeUnzipped ?? 0) / (1024 * 1024)).toFixed(0)}MB`);
  sections.push("");

  sections.push("### Usage");
  sections.push(`Function Count: ${usage?.FunctionCount ?? 0}`);

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

  const hints: string[] = [
    "Default concurrent execution limit is 1000 per region — request increase via AWS Support",
    "Use tl_concurrency_capacity_planner for per-function concurrency breakdown",
    ...(Number(codeUsagePct) > 80 ? [`WARNING: Code storage at ${codeUsagePct}% — approaching limit`] : []),
    ...(unreserved < 100 ? ["WARNING: Unreserved concurrency < 100 — throttling risk"] : []),
  ];

  return { content: trimmed, hints, pagination };
};
