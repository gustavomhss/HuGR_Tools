import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { LambdaProvider } from "../../adapter/client.js";
import type { EventSourceTriageParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import {
  ListEventSourceMappingsCommand,
} from "@aws-sdk/client-lambda";

export const eventSourceTriageHandler = async (
  rawParams: EventSourceTriageParams,
  ctx: ToolContext<LambdaProvider>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as EventSourceTriageParams;
  const maxItems = params.limit ?? 50;

  const cmdInput: Record<string, unknown> = { MaxItems: maxItems };
  if (params.function_name) cmdInput.FunctionName = params.function_name;
  if (params.event_source_arn) cmdInput.EventSourceArn = params.event_source_arn;

  const response = await ctx.provider.lambda.send(new ListEventSourceMappingsCommand(cmdInput));
  const mappings = response.EventSourceMappings ?? [];

  if (mappings.length === 0) {
    throw noDataError("event source mappings", params.function_name ?? "all functions");
  }

  const sections: string[] = [];
  sections.push(`## Event Source Mappings (${mappings.length})`);

  const errorMappings = mappings.filter(m => m.State !== "Enabled" || (m.LastProcessingResult && m.LastProcessingResult !== "OK" && m.LastProcessingResult !== "No records processed"));
  if (errorMappings.length > 0) {
    sections.push(`WARNING: ${errorMappings.length} mapping(s) in non-healthy state`);
  }
  sections.push("");

  const headers = ["UUID", "SourceType", "Function", "State", "Batch", "Parallel", "LastResult", "HasDest"];
  const rows = mappings.map(m => {
    const srcArn = m.EventSourceArn ?? "";
    const parts = srcArn.split(":");
    const srcType = parts[2] ?? "unknown";
    const funcParts = (m.FunctionArn ?? "").split(":");
    const funcName = funcParts[funcParts.length - 1] ?? "unknown";
    const hasDest = !!(m.DestinationConfig?.OnFailure?.Destination || m.DestinationConfig?.OnSuccess?.Destination);

    return {
      UUID: sanitizeForOutput((m.UUID ?? "").slice(0, 8)),
      SourceType: sanitizeForOutput(srcType),
      Function: sanitizeForOutput(funcName),
      State: sanitizeForOutput(m.State ?? "unknown"),
      Batch: String(m.BatchSize ?? 0),
      Parallel: String(m.ParallelizationFactor ?? 1),
      LastResult: sanitizeForOutput(m.LastProcessingResult ?? "N/A"),
      HasDest: hasDest ? "yes" : "no",
    };
  });

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, mappings.length, rows.length, 0);

  const noDest = mappings.filter(m => !m.DestinationConfig?.OnFailure?.Destination).length;
  const hints: string[] = [
    "Mappings with no DestinationConfig may silently drop failed events",
    "Use tl_function_health_snapshot for deep inspection of the target function",
    ...(noDest > 0 ? [`${noDest} mapping(s) have no on-failure destination — events may be lost`] : []),
    ...(errorMappings.length > 0 ? [`${errorMappings.length} mapping(s) need attention — check State and LastProcessingResult`] : []),
  ];

  return { content: trimmed, hints, pagination };
};
