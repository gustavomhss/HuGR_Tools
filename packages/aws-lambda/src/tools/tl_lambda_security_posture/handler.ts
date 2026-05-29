import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { LambdaProvider } from "../../adapter/client.js";
import type { LambdaSecurityPostureParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import {
  ListFunctionsCommand,
  GetFunctionCodeSigningConfigCommand,
  ListFunctionUrlConfigsCommand,
  GetRuntimeManagementConfigCommand,
} from "@aws-sdk/client-lambda";

const DEPRECATED_RUNTIMES = new Set([
  "python2.7", "python3.6", "python3.7", "python3.8",
  "nodejs10.x", "nodejs12.x", "nodejs14.x", "nodejs16.x",
  "dotnetcore2.1", "dotnetcore3.1", "dotnet5.0", "dotnet6",
  "java8", "ruby2.5", "ruby2.7",
  "go1.x",
]);

export const lambdaSecurityPostureHandler = async (
  rawParams: LambdaSecurityPostureParams,
  ctx: ToolContext<LambdaProvider>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as LambdaSecurityPostureParams;
  const maxItems = params.limit ?? 50;

  const rFunctions = await ctx.provider.lambda.send(new ListFunctionsCommand({ MaxItems: maxItems }));
  const functions = rFunctions.Functions ?? [];

  if (functions.length === 0) {
    throw noDataError("functions", "this account/region");
  }

  // Parallel checks for each function (limit concurrency to first 20)
  const toCheck = functions.slice(0, 20);
  const checks = await Promise.allSettled(
    toCheck.map(async f => {
      const name = f.FunctionName!;
      const [codeSign, urls, rtMgmt] = await Promise.allSettled([
        ctx.provider.lambda.send(new GetFunctionCodeSigningConfigCommand({ FunctionName: name })),
        ctx.provider.lambda.send(new ListFunctionUrlConfigsCommand({ FunctionName: name, MaxItems: 5 })),
        ctx.provider.lambda.send(new GetRuntimeManagementConfigCommand({ FunctionName: name })),
      ]);
      return { name, codeSign, urls, rtMgmt, runtime: f.Runtime ?? "unknown" };
    }),
  );

  let withCodeSigning = 0;
  let withPublicUrl = 0;
  let deprecatedRuntime = 0;
  const findings: Array<{ name: string; severity: string; finding: string }> = [];

  for (const check of checks) {
    if (check.status !== "fulfilled") continue;
    const { name, codeSign, urls, runtime } = check.value;

    // Code signing check
    if (codeSign.status === "fulfilled" && codeSign.value.CodeSigningConfigArn) {
      withCodeSigning++;
    } else {
      findings.push({ name, severity: "MEDIUM", finding: "No code signing config" });
    }

    // URL exposure
    if (urls.status === "fulfilled") {
      const urlConfigs = urls.value.FunctionUrlConfigs ?? [];
      for (const u of urlConfigs) {
        if (u.AuthType === "NONE") {
          withPublicUrl++;
          findings.push({ name, severity: "CRITICAL", finding: `Public URL (AuthType=NONE): ${sanitizeForOutput(u.FunctionUrl ?? "")}` });
        }
      }
    }

    // Deprecated runtime
    if (DEPRECATED_RUNTIMES.has(runtime)) {
      deprecatedRuntime++;
      findings.push({ name, severity: "HIGH", finding: `Deprecated runtime: ${sanitizeForOutput(runtime)}` });
    }
  }

  findings.sort((a, b) => {
    const order: Record<string, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
    return (order[a.severity] ?? 4) - (order[b.severity] ?? 4);
  });

  const sections: string[] = [];
  sections.push("## Lambda Security Posture");
  sections.push(`Functions scanned: ${toCheck.length}/${functions.length}`);
  sections.push(`Code signing: ${withCodeSigning}/${toCheck.length} protected`);
  sections.push(`Public URLs: ${withPublicUrl}`);
  sections.push(`Deprecated runtimes: ${deprecatedRuntime}`);
  sections.push(`Total findings: ${findings.length}`);
  sections.push("");

  if (findings.length > 0) {
    sections.push("## Findings");
    const headers = ["Severity", "Function", "Finding"];
    const rows = findings.map(f => ({
      Severity: f.severity,
      Function: sanitizeForOutput(f.name),
      Finding: f.finding.slice(0, 100),
    }));
    sections.push(formatCSV(headers, rows));
  } else {
    sections.push("No security findings detected.");
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, findings.length, findings.length, 0);

  const hints: string[] = [
    "Functions with AuthType=NONE on URL configs are publicly invocable",
    "Use tl_code_signing_compliance for detailed code signing audit",
    "Use tl_function_policy_analyzer to audit resource-based IAM policies",
    ...(withPublicUrl > 0 ? [`CRITICAL: ${withPublicUrl} function(s) with public URL endpoints`] : []),
    ...(deprecatedRuntime > 0 ? [`${deprecatedRuntime} function(s) using deprecated runtimes — security patches may be missing`] : []),
  ];

  return { content: trimmed, hints, pagination };
};
