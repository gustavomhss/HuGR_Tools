import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { LambdaProvider } from "../../adapter/client.js";
import type { AsyncInvocationConfigParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import {
  ListFunctionsCommand,
  ListFunctionEventInvokeConfigsCommand,
} from "@aws-sdk/client-lambda";

export const asyncInvocationConfigHandler = async (
  rawParams: AsyncInvocationConfigParams,
  ctx: ToolContext<LambdaProvider>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as AsyncInvocationConfigParams;

  let functionNames: string[];
  if (params.function_name) {
    functionNames = [params.function_name];
  } else {
    const maxItems = params.limit ?? 50;
    const response = await ctx.provider.lambda.send(new ListFunctionsCommand({ MaxItems: maxItems }));
    functionNames = (response.Functions ?? []).map(f => f.FunctionName!).filter(Boolean);
  }

  // Get async configs for each function
  const configResults = await Promise.allSettled(
    functionNames.map(name =>
      ctx.provider.lambda.send(new ListFunctionEventInvokeConfigsCommand({ FunctionName: name, MaxItems: 10 }))
        .then(r => ({ name, configs: r.FunctionEventInvokeConfigs ?? [] })),
    ),
  );

  const entries: Array<{
    name: string; maxRetries: string; maxAge: string; onSuccess: string; onFailure: string;
  }> = [];

  let noFailureDest = 0;

  for (const r of configResults) {
    if (r.status !== "fulfilled") continue;
    if (r.value.configs.length === 0) {
      entries.push({
        name: r.value.name,
        maxRetries: "2 (default)",
        maxAge: "6h (default)",
        onSuccess: "none",
        onFailure: "none",
      });
      noFailureDest++;
    } else {
      for (const c of r.value.configs) {
        const onSuccess = c.DestinationConfig?.OnSuccess?.Destination ?? "none";
        const onFailure = c.DestinationConfig?.OnFailure?.Destination ?? "none";
        if (onFailure === "none") noFailureDest++;

        entries.push({
          name: r.value.name,
          maxRetries: c.MaximumRetryAttempts !== undefined ? String(c.MaximumRetryAttempts) : "2 (default)",
          maxAge: c.MaximumEventAgeInSeconds !== undefined ? `${(c.MaximumEventAgeInSeconds / 3600).toFixed(1)}h` : "6h (default)",
          onSuccess: onSuccess === "none" ? "none" : sanitizeForOutput(onSuccess.split(":").pop() ?? ""),
          onFailure: onFailure === "none" ? "none" : sanitizeForOutput(onFailure.split(":").pop() ?? ""),
        });
      }
    }
  }

  const sections: string[] = [];
  sections.push("## Async Invocation Config");
  sections.push(`Functions checked: ${functionNames.length} | Without failure destination: ${noFailureDest}`);
  sections.push("");

  const headers = ["Function", "MaxRetries", "MaxAge", "OnSuccess", "OnFailure"];
  const rows = entries.map(e => ({
    Function: sanitizeForOutput(e.name),
    MaxRetries: e.maxRetries,
    MaxAge: e.maxAge,
    OnSuccess: e.onSuccess,
    OnFailure: e.onFailure,
  }));

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, entries.length, rows.length, 0);

  const hints: string[] = [
    "Default async config: 2 retries, 6 hours max age, no destinations",
    "Functions without on-failure destinations may silently lose failed events",
    ...(noFailureDest > 0 ? [`WARNING: ${noFailureDest} function(s) have no on-failure destination — events may be lost`] : []),
  ];

  return { content: trimmed, hints, pagination };
};
