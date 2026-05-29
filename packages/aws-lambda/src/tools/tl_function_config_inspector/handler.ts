import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { LambdaProvider } from "../../adapter/client.js";
import type { FunctionConfigInspectorParams } from "./schema.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import {
  GetFunctionCommand,
  GetFunctionConfigurationCommand,
} from "@aws-sdk/client-lambda";

export const functionConfigInspectorHandler = async (
  rawParams: FunctionConfigInspectorParams,
  ctx: ToolContext<LambdaProvider>,
): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "function_name");
  const params = rawParams as unknown as FunctionConfigInspectorParams;

  const fnName = params.function_name;
  const qualifier = params.qualifier;

  const [rFunc, rConfig] = await Promise.allSettled([
    ctx.provider.lambda.send(new GetFunctionCommand({ FunctionName: fnName, Qualifier: qualifier })),
    ctx.provider.lambda.send(new GetFunctionConfigurationCommand({ FunctionName: fnName, Qualifier: qualifier })),
  ]);

  if (rFunc.status === "rejected") {
    const err = rFunc.reason as Error;
    if (err.name === "ResourceNotFoundException") throw noDataError(params.function_name, "Lambda functions");
    throw err;
  }

  const func = rFunc.value;
  const cfg = rConfig.status === "fulfilled" ? rConfig.value : func.Configuration;

  const sections: string[] = [];

  sections.push(`## Function: ${sanitizeForOutput(cfg?.FunctionName ?? "")}`);
  sections.push(`ARN: ${sanitizeForOutput(cfg?.FunctionArn ?? "")}`);
  sections.push(`Description: ${sanitizeForOutput(cfg?.Description ?? "none")}`);
  sections.push("");

  sections.push("## Runtime Config");
  sections.push(`Runtime: ${sanitizeForOutput(cfg?.Runtime ?? "N/A")}`);
  sections.push(`Handler: ${sanitizeForOutput(cfg?.Handler ?? "N/A")}`);
  sections.push(`Architecture: ${cfg?.Architectures?.[0] ?? "x86_64"}`);
  sections.push(`Package Type: ${sanitizeForOutput(cfg?.PackageType ?? "Zip")}`);
  sections.push("");

  sections.push("## Resources");
  sections.push(`Memory: ${cfg?.MemorySize ?? 0}MB`);
  sections.push(`Timeout: ${cfg?.Timeout ?? 0}s`);
  sections.push(`Ephemeral Storage: ${cfg?.EphemeralStorage?.Size ?? 512}MB`);
  sections.push(`Code Size: ${((cfg?.CodeSize ?? 0) / 1024).toFixed(1)}KB`);
  sections.push("");

  // VPC
  const vpc = cfg?.VpcConfig;
  if (vpc?.SubnetIds && vpc.SubnetIds.length > 0) {
    sections.push("## VPC");
    sections.push(`Subnets: ${vpc.SubnetIds.length} (${vpc.SubnetIds.map(s => sanitizeForOutput(s ?? "")).join(", ")})`);
    sections.push(`Security Groups: ${(vpc.SecurityGroupIds ?? []).length}`);
    sections.push("");
  }

  // Environment (keys only)
  const envVars = cfg?.Environment?.Variables;
  if (envVars) {
    const keys = Object.keys(envVars);
    sections.push("## Environment Variables (keys only, values redacted)");
    sections.push(keys.map(k => `  ${sanitizeForOutput(k)}`).join("\n"));
    sections.push("");
  }

  // Layers
  const layers = cfg?.Layers ?? [];
  if (layers.length > 0) {
    sections.push("## Layers");
    for (const l of layers) {
      sections.push(`  ${sanitizeForOutput(l.Arn ?? "")} (${l.CodeSize ? `${(l.CodeSize / 1024).toFixed(1)}KB` : "unknown size"})`);
    }
    sections.push("");
  }

  // Tracing
  sections.push("## Tracing");
  sections.push(`Mode: ${sanitizeForOutput(cfg?.TracingConfig?.Mode ?? "PassThrough")}`);
  sections.push("");

  // State
  sections.push("## State");
  sections.push(`State: ${sanitizeForOutput(cfg?.State ?? "unknown")}`);
  if (cfg?.StateReason) sections.push(`Reason: ${sanitizeForOutput(cfg.StateReason)}`);
  sections.push(`Last Update: ${sanitizeForOutput(cfg?.LastUpdateStatus ?? "N/A")}`);
  if (cfg?.LastUpdateStatusReason) sections.push(`Update Reason: ${sanitizeForOutput(cfg.LastUpdateStatusReason)}`);

  // Tags
  if (func.Tags && Object.keys(func.Tags).length > 0) {
    sections.push("");
    sections.push("## Tags");
    for (const [k, v] of Object.entries(func.Tags)) {
      sections.push(`  ${sanitizeForOutput(k)}: ${sanitizeForOutput(v)}`);
    }
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

  const hasVpc = !!(vpc?.SubnetIds && vpc.SubnetIds.length > 0);
  const hints: string[] = [
    "Environment variable values are redacted — use AWS Console for sensitive value inspection",
    "Use tl_function_health_snapshot for concurrency and event source details",
    ...(hasVpc ? ["Function is in VPC — cold starts may be impacted by ENI creation"] : []),
  ];

  return { content: trimmed, hints, pagination };
};
