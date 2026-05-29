import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { LambdaProvider } from "../../adapter/client.js";
import type { AliasTrafficAnalyzerParams } from "./schema.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import {
  ListAliasesCommand,
  ListVersionsByFunctionCommand,
} from "@aws-sdk/client-lambda";

export const aliasTrafficAnalyzerHandler = async (
  rawParams: AliasTrafficAnalyzerParams,
  ctx: ToolContext<LambdaProvider>,
): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "function_name");
  const params = rawParams as unknown as AliasTrafficAnalyzerParams;

  const [rAliases, rVersions] = await Promise.allSettled([
    ctx.provider.lambda.send(new ListAliasesCommand({ FunctionName: params.function_name, MaxItems: 50 })),
    ctx.provider.lambda.send(new ListVersionsByFunctionCommand({ FunctionName: params.function_name, MaxItems: 50 })),
  ]);

  if (rAliases.status === "rejected") {
    const err = rAliases.reason as Error;
    if (err.name === "ResourceNotFoundException") throw noDataError(params.function_name, "Lambda functions");
    throw err;
  }

  const aliases = rAliases.value.Aliases ?? [];
  const versions = rVersions.status === "fulfilled" ? (rVersions.value.Versions ?? []) : [];

  const sections: string[] = [];
  sections.push(`## Aliases for ${sanitizeForOutput(params.function_name)}`);
  sections.push("");

  if (aliases.length === 0) {
    sections.push("No aliases configured for this function.");
  } else {
    const aliasHeaders = ["Name", "Version", "Description", "Routing"];
    const aliasRows = aliases.map(a => {
      const weights = a.RoutingConfig?.AdditionalVersionWeights ?? {};
      const weightStr = Object.entries(weights).map(([v, w]) => `v${v}:${(w * 100).toFixed(0)}%`).join(", ");
      return {
        Name: sanitizeForOutput(a.Name ?? ""),
        Version: sanitizeForOutput(a.FunctionVersion ?? ""),
        Description: sanitizeForOutput(a.Description ?? "").slice(0, 50),
        Routing: weightStr || "100% primary",
      };
    });
    sections.push(formatCSV(aliasHeaders, aliasRows));

    // Canary deployments
    const canary = aliases.filter(a => a.RoutingConfig?.AdditionalVersionWeights && Object.keys(a.RoutingConfig.AdditionalVersionWeights).length > 0);
    if (canary.length > 0) {
      sections.push("");
      sections.push("## Active Canary Deployments");
      for (const c of canary) {
        const weights = c.RoutingConfig!.AdditionalVersionWeights!;
        sections.push(`  ${sanitizeForOutput(c.Name ?? "")}: primary=v${c.FunctionVersion}, canary=${Object.entries(weights).map(([v, w]) => `v${v}@${(w * 100).toFixed(0)}%`).join(", ")}`);
      }
    }
  }

  // Versions
  sections.push("");
  sections.push(`## Versions (${versions.length})`);
  if (versions.length > 0) {
    const vHeaders = ["Version", "Runtime", "State", "LastModified"];
    const vRows = versions.slice(0, 20).map(v => ({
      Version: sanitizeForOutput(v.Version ?? ""),
      Runtime: sanitizeForOutput(v.Runtime ?? "N/A"),
      State: sanitizeForOutput(v.State ?? "unknown"),
      LastModified: sanitizeForOutput(v.LastModified ?? ""),
    }));
    sections.push(formatCSV(vHeaders, vRows));
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, aliases.length + versions.length, aliases.length + versions.length, 0);

  const latestAlias = aliases.find(a => a.FunctionVersion === "$LATEST");
  const hints: string[] = [
    "Aliases with RoutingConfig.AdditionalVersionWeights are doing weighted routing (canary)",
    "Use tl_function_health_snapshot for function config and concurrency details",
    ...(latestAlias ? [`WARNING: Alias '${sanitizeForOutput(latestAlias.Name ?? "")}' points to $LATEST — non-deterministic behavior`] : []),
  ];

  return { content: trimmed, hints, pagination };
};
