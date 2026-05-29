import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { LambdaProvider } from "../../adapter/client.js";
import type { FunctionHealthSnapshotParams } from "./schema.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import {
  GetFunctionCommand,
  GetFunctionConfigurationCommand,
  GetFunctionConcurrencyCommand,
  ListProvisionedConcurrencyConfigsCommand,
  ListFunctionUrlConfigsCommand,
  ListEventSourceMappingsCommand,
  GetRuntimeManagementConfigCommand,
} from "@aws-sdk/client-lambda";

export const functionHealthSnapshotHandler = async (
  rawParams: FunctionHealthSnapshotParams,
  ctx: ToolContext<LambdaProvider>,
): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "function_name");
  const params = rawParams as unknown as FunctionHealthSnapshotParams;

  const fnName = params.function_name;

  const [rFunc, rConfig, rConc, rProv, rUrls, rEsm, rRuntime] = await Promise.allSettled([
    ctx.provider.lambda.send(new GetFunctionCommand({ FunctionName: fnName })),
    ctx.provider.lambda.send(new GetFunctionConfigurationCommand({ FunctionName: fnName })),
    ctx.provider.lambda.send(new GetFunctionConcurrencyCommand({ FunctionName: fnName })),
    ctx.provider.lambda.send(new ListProvisionedConcurrencyConfigsCommand({ FunctionName: fnName, MaxItems: 10 })),
    ctx.provider.lambda.send(new ListFunctionUrlConfigsCommand({ FunctionName: fnName, MaxItems: 10 })),
    ctx.provider.lambda.send(new ListEventSourceMappingsCommand({ FunctionName: fnName, MaxItems: 20 })),
    ctx.provider.lambda.send(new GetRuntimeManagementConfigCommand({ FunctionName: fnName })),
  ]);

  if (rFunc.status === "rejected") {
    const err = rFunc.reason as Error;
    if (err.name === "ResourceNotFoundException") {
      throw noDataError(fnName, "Lambda functions");
    }
    throw err;
  }

  const func = rFunc.value;
  const config = rConfig.status === "fulfilled" ? rConfig.value : null;
  const concurrency = rConc.status === "fulfilled" ? rConc.value : null;
  const provisioned = rProv.status === "fulfilled" ? rProv.value : null;
  const urls = rUrls.status === "fulfilled" ? rUrls.value : null;
  const esm = rEsm.status === "fulfilled" ? rEsm.value : null;
  const runtime = rRuntime.status === "fulfilled" ? rRuntime.value : null;

  const cfg = config ?? func.Configuration;
  const safeName = sanitizeForOutput(cfg?.FunctionName ?? fnName);
  const safeRuntime = sanitizeForOutput(cfg?.Runtime ?? "unknown");
  const memory = cfg?.MemorySize ?? 0;
  const timeout = cfg?.Timeout ?? 0;
  const state = sanitizeForOutput(cfg?.State ?? "unknown");
  const arch = cfg?.Architectures?.[0] ?? "x86_64";
  const pkgType = sanitizeForOutput(cfg?.PackageType ?? "Zip");
  const codeSize = func.Configuration?.CodeSize ?? 0;
  const lastModified = sanitizeForOutput(cfg?.LastModified ?? "unknown");
  const handler = sanitizeForOutput(cfg?.Handler ?? "N/A");
  const hasVpc = !!(cfg?.VpcConfig?.SubnetIds && cfg.VpcConfig.SubnetIds.length > 0);
  const layerCount = cfg?.Layers?.length ?? 0;

  const sections: string[] = [];

  // Function summary
  sections.push(`## Function: ${safeName}`);
  sections.push(`Runtime: ${safeRuntime} | Memory: ${memory}MB | Timeout: ${timeout}s`);
  sections.push(`State: ${state} | Arch: ${arch} | Package: ${pkgType}`);
  sections.push(`Code: ${(codeSize / 1024).toFixed(1)}KB | Handler: ${handler}`);
  sections.push(`Last Modified: ${lastModified}`);
  if (hasVpc) {
    const subnets = cfg?.VpcConfig?.SubnetIds?.length ?? 0;
    const sgs = cfg?.VpcConfig?.SecurityGroupIds?.length ?? 0;
    sections.push(`VPC: ${subnets} subnets, ${sgs} security groups`);
  }
  if (layerCount > 0) {
    sections.push(`Layers: ${layerCount}`);
  }

  // Concurrency
  sections.push("");
  sections.push("## Concurrency");
  const reserved = concurrency?.ReservedConcurrentExecutions;
  sections.push(`Reserved: ${reserved !== undefined && reserved !== null ? reserved : "none (uses unreserved pool)"}`);

  const provConfigs = provisioned?.ProvisionedConcurrencyConfigs ?? [];
  if (provConfigs.length > 0) {
    sections.push("Provisioned:");
    for (const pc of provConfigs) {
      const qual = sanitizeForOutput(pc.FunctionArn?.split(":").pop() ?? "");
      sections.push(`  ${qual}: ${pc.AllocatedProvisionedConcurrentExecutions}/${pc.RequestedProvisionedConcurrentExecutions} (${sanitizeForOutput(pc.Status ?? "")})`);
    }
  } else {
    sections.push("Provisioned: none");
  }

  // URL configs
  const urlConfigs = urls?.FunctionUrlConfigs ?? [];
  if (urlConfigs.length > 0) {
    sections.push("");
    sections.push("## Function URLs");
    for (const u of urlConfigs) {
      const authType = sanitizeForOutput(u.AuthType ?? "");
      const invokeMode = sanitizeForOutput(u.InvokeMode ?? "BUFFERED");
      sections.push(`  ${sanitizeForOutput(u.FunctionUrl ?? "")} | Auth: ${authType} | Mode: ${invokeMode}`);
    }
  }

  // Event sources
  const mappings = esm?.EventSourceMappings ?? [];
  if (mappings.length > 0) {
    sections.push("");
    sections.push("## Event Sources");
    for (const m of mappings) {
      const srcArn = sanitizeForOutput(m.EventSourceArn ?? "unknown");
      const srcType = srcArn.split(":")[2] ?? "unknown";
      const mState = sanitizeForOutput(m.State ?? "unknown");
      const batch = m.BatchSize ?? 0;
      const lastRes = sanitizeForOutput(m.LastProcessingResult ?? "N/A");
      sections.push(`  ${srcType} | State: ${mState} | Batch: ${batch} | Last: ${lastRes}`);
    }
  }

  // Runtime management
  if (runtime) {
    sections.push("");
    sections.push("## Runtime Management");
    sections.push(`Update Policy: ${sanitizeForOutput(runtime.UpdateRuntimeOn ?? "Auto")}`);
    if (runtime.RuntimeVersionArn) {
      sections.push(`Runtime Version: ${sanitizeForOutput(runtime.RuntimeVersionArn)}`);
    }
  }

  // Cold start risk assessment
  sections.push("");
  sections.push("## Cold Start Risk");
  const risks: string[] = [];
  if (hasVpc) risks.push("VPC attached (ENI creation delay)");
  if (layerCount > 3) risks.push(`${layerCount} layers (download overhead)`);
  if (provConfigs.length === 0) risks.push("No provisioned concurrency");
  if (codeSize > 50 * 1024 * 1024) risks.push("Large code package (>50MB)");

  if (risks.length === 0) {
    sections.push("Risk: LOW");
  } else if (risks.length <= 2) {
    sections.push("Risk: MEDIUM");
    for (const r of risks) sections.push(`  - ${r}`);
  } else {
    sections.push("Risk: HIGH");
    for (const r of risks) sections.push(`  - ${r}`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

  const hints: string[] = [
    "Use tl_alias_traffic_analyzer to see alias routing for this function",
    "Use tl_function_policy_analyzer to audit the resource-based IAM policy",
    ...(hasVpc && provConfigs.length === 0 ? ["Consider provisioned concurrency to mitigate VPC cold starts"] : []),
    ...(urlConfigs.some(u => u.AuthType === "NONE") ? ["WARNING: Function URL with AuthType=NONE is publicly accessible"] : []),
  ];

  return { content: trimmed, hints, pagination };
};
