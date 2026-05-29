import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { LambdaProvider } from "../../adapter/client.js";
import type { FunctionUrlExposureParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import {
  ListFunctionsCommand,
  ListFunctionUrlConfigsCommand,
  GetFunctionUrlConfigCommand,
} from "@aws-sdk/client-lambda";

export const functionUrlExposureHandler = async (
  rawParams: FunctionUrlExposureParams,
  ctx: ToolContext<LambdaProvider>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as FunctionUrlExposureParams;

  let functionNames: string[];
  if (params.function_name) {
    functionNames = [params.function_name];
  } else {
    const maxItems = params.limit ?? 50;
    const response = await ctx.provider.lambda.send(new ListFunctionsCommand({ MaxItems: maxItems }));
    functionNames = (response.Functions ?? []).map(f => f.FunctionName!).filter(Boolean);
  }

  // Check URL configs for each function
  const urlResults = await Promise.allSettled(
    functionNames.map(name =>
      ctx.provider.lambda.send(new ListFunctionUrlConfigsCommand({ FunctionName: name, MaxItems: 5 }))
        .then(r => ({ name, configs: r.FunctionUrlConfigs ?? [] })),
    ),
  );

  const urlEntries: Array<{ name: string; url: string; authType: string; invokeMode: string; corsOrigins: string }> = [];
  for (const r of urlResults) {
    if (r.status !== "fulfilled") continue;
    for (const u of r.value.configs) {
      urlEntries.push({
        name: r.value.name,
        url: u.FunctionUrl ?? "",
        authType: u.AuthType ?? "unknown",
        invokeMode: u.InvokeMode ?? "BUFFERED",
        corsOrigins: u.Cors?.AllowOrigins?.join(", ") ?? "none",
      });
    }
  }

  const sections: string[] = [];
  const publicCount = urlEntries.filter(e => e.authType === "NONE").length;
  const iamCount = urlEntries.filter(e => e.authType === "AWS_IAM").length;

  sections.push("## Function URL Exposure");
  sections.push(`Total URLs: ${urlEntries.length} | IAM-protected: ${iamCount} | Public (NONE): ${publicCount}`);
  sections.push(`Functions scanned: ${functionNames.length}`);
  sections.push("");

  if (urlEntries.length === 0) {
    sections.push("No function URLs configured.");
  } else {
    const headers = ["Function", "AuthType", "InvokeMode", "CORS", "URL"];
    const rows = urlEntries.map(e => ({
      Function: sanitizeForOutput(e.name),
      AuthType: e.authType === "NONE" ? "NONE (PUBLIC)" : sanitizeForOutput(e.authType),
      InvokeMode: sanitizeForOutput(e.invokeMode),
      CORS: sanitizeForOutput(e.corsOrigins).slice(0, 40),
      URL: sanitizeForOutput(e.url).slice(0, 60),
    }));
    sections.push(formatCSV(headers, rows));
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, urlEntries.length, urlEntries.length, 0);

  const hints: string[] = [
    "AuthType=NONE means anyone with the URL can invoke the function",
    "Use tl_lambda_security_posture for a comprehensive security audit",
    ...(publicCount > 0 ? [`CRITICAL: ${publicCount} function(s) with public URL endpoints (AuthType=NONE)`] : []),
  ];

  return { content: trimmed, hints, pagination };
};
