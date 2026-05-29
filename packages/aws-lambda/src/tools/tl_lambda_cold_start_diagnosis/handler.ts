import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { LambdaProvider } from "../../adapter/client.js";
import type { LambdaColdStartDiagnosisParams } from "./schema.js";
import type { ColdStartRisk } from "./types.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import {
  ListFunctionsCommand,
  GetAccountSettingsCommand,
} from "@aws-sdk/client-lambda";

export const lambdaColdStartDiagnosisHandler = async (
  rawParams: LambdaColdStartDiagnosisParams,
  ctx: ToolContext<LambdaProvider>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as LambdaColdStartDiagnosisParams;
  const maxItems = params.limit ?? 50;

  const [rFunctions, rAccount] = await Promise.allSettled([
    ctx.provider.lambda.send(new ListFunctionsCommand({ MaxItems: maxItems })),
    ctx.provider.lambda.send(new GetAccountSettingsCommand({})),
  ]);

  if (rFunctions.status === "rejected") throw rFunctions.reason as Error;
  const functions = rFunctions.value.Functions ?? [];
  const account = rAccount.status === "fulfilled" ? rAccount.value : null;

  let filtered = functions;
  if (params.runtime_filter) {
    filtered = functions.filter(f => f.Runtime === params.runtime_filter);
  }

  const risks: ColdStartRisk[] = filtered.map(f => {
    const hasVpc = !!(f.VpcConfig?.SubnetIds && f.VpcConfig.SubnetIds.length > 0);
    const layerCount = f.Layers?.length ?? 0;
    const codeSize = f.CodeSize ?? 0;
    const packageType = f.PackageType ?? "Zip";

    const riskFactors: string[] = [];
    if (hasVpc) riskFactors.push("VPC");
    if (layerCount > 3) riskFactors.push(`${layerCount} layers`);
    if (codeSize > 50 * 1024 * 1024) riskFactors.push("Large package (>50MB)");
    if (packageType === "Image") riskFactors.push("Container image");
    if ((f.MemorySize ?? 128) < 256) riskFactors.push("Low memory (<256MB)");

    let riskLevel: "HIGH" | "MEDIUM" | "LOW" = "LOW";
    if (riskFactors.length >= 3) riskLevel = "HIGH";
    else if (riskFactors.length >= 1) riskLevel = "MEDIUM";

    return {
      name: f.FunctionName ?? "unknown",
      runtime: f.Runtime ?? "unknown",
      memory: f.MemorySize ?? 0,
      codeSize,
      hasVpc,
      layerCount,
      hasProvisioned: false,
      packageType,
      riskLevel,
      riskFactors,
    };
  });

  risks.sort((a, b) => {
    const order = { HIGH: 0, MEDIUM: 1, LOW: 2 };
    return order[a.riskLevel] - order[b.riskLevel];
  });

  const sections: string[] = [];

  // Account summary
  if (account) {
    const limit = account.AccountLimit;
    const usage = account.AccountUsage;
    sections.push("## Account Concurrency");
    sections.push(`Limit: ${limit?.ConcurrentExecutions ?? "unknown"} | Unreserved: ${limit?.UnreservedConcurrentExecutions ?? "unknown"}`);
    sections.push(`Functions: ${usage?.FunctionCount ?? 0} | Code Storage: ${((usage?.TotalCodeSize ?? 0) / (1024 * 1024 * 1024)).toFixed(2)}GB`);
    sections.push("");
  }

  // Risk table
  sections.push(`## Cold Start Risk (${filtered.length} functions)`);
  const high = risks.filter(r => r.riskLevel === "HIGH").length;
  const medium = risks.filter(r => r.riskLevel === "MEDIUM").length;
  const low = risks.filter(r => r.riskLevel === "LOW").length;
  sections.push(`HIGH: ${high} | MEDIUM: ${medium} | LOW: ${low}`);
  sections.push("");

  const headers = ["Name", "Runtime", "Memory", "CodeMB", "Risk", "Factors"];
  const rows = risks.map(r => ({
    Name: sanitizeForOutput(r.name),
    Runtime: sanitizeForOutput(r.runtime),
    Memory: `${r.memory}MB`,
    CodeMB: `${(r.codeSize / (1024 * 1024)).toFixed(1)}`,
    Risk: r.riskLevel,
    Factors: r.riskFactors.join("; ") || "none",
  }));

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, filtered.length, risks.length, 0);

  const hints: string[] = [
    "Functions in VPC with no provisioned concurrency have highest cold start risk",
    "Use tl_function_health_snapshot for deep inspection of a specific function",
    "Use tl_concurrency_capacity_planner to check provisioned concurrency allocations",
    ...(high > 0 ? [`${high} functions at HIGH cold start risk — consider provisioned concurrency`] : []),
  ];

  return { content: trimmed, hints, pagination };
};
