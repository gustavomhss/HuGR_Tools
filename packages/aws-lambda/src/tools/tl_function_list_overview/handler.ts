import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { LambdaProvider } from "../../adapter/client.js";
import type { FunctionListOverviewParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import {
  ListFunctionsCommand,
  type FunctionConfiguration,
} from "@aws-sdk/client-lambda";

function resolveMaxPages(env?: Record<string, unknown>): number {
  const raw = env?.["HUGR_MAX_PAGES"];
  if (typeof raw === "string") {
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 1 && n <= 200) return Math.floor(n);
  }
  return 10;
}

export const functionListOverviewHandler = async (
  rawParams: FunctionListOverviewParams,
  ctx: ToolContext<LambdaProvider>,
): Promise<ToolResult> => {
  const params = rawParams;

  // Paginate ListFunctions with hard cap of 10 pages
  const allFunctions: FunctionConfiguration[] = [];
  let nextMarker: string | undefined = params.cursor;
  const MAX_PAGES = resolveMaxPages(ctx.env);
  for (let page = 0; page < MAX_PAGES; page++) {
    const response = await ctx.provider.lambda.send(
      new ListFunctionsCommand({ MaxItems: 50, Marker: nextMarker }),
    );
    allFunctions.push(...(response.Functions ?? []));
    nextMarker = response.NextMarker;
    if (!nextMarker) break;
  }
  const truncatedByPageCap = !!nextMarker;
  let functions = allFunctions;

  if (functions.length === 0) {
    throw noDataError("functions", "this account/region");
  }

  if (params.runtime_filter) {
    functions = functions.filter(f => f.Runtime === params.runtime_filter);
    if (functions.length === 0) {
      throw noDataError("functions", `runtime=${params.runtime_filter}`);
    }
  }

  // Runtime distribution
  const runtimeCounts: Record<string, number> = {};
  const archCounts: Record<string, number> = {};
  for (const f of functions) {
    const rt = f.Runtime ?? "unknown";
    runtimeCounts[rt] = (runtimeCounts[rt] ?? 0) + 1;
    const arch = f.Architectures?.[0] ?? "x86_64";
    archCounts[arch] = (archCounts[arch] ?? 0) + 1;
  }

  const sections: string[] = [];
  sections.push(`## Lambda Functions (${functions.length})`);
  sections.push("");

  // Runtime distribution
  sections.push("Runtime Distribution:");
  for (const [rt, count] of Object.entries(runtimeCounts).sort((a, b) => b[1] - a[1])) {
    sections.push(`  ${rt}: ${count}`);
  }
  sections.push("");

  // Architecture distribution
  sections.push("Architecture Distribution:");
  for (const [arch, count] of Object.entries(archCounts)) {
    sections.push(`  ${arch}: ${count}`);
  }
  sections.push("");

  // Functions table
  const maxResults = getMaxResults("concise");
  const shown = functions.slice(0, maxResults);

  const headers = ["Name", "Runtime", "Memory", "Timeout", "CodeKB", "State", "LastModified"];
  const rows = shown.map(f => ({
    Name: sanitizeForOutput(f.FunctionName ?? ""),
    Runtime: sanitizeForOutput(f.Runtime ?? "N/A"),
    Memory: `${f.MemorySize ?? 0}`,
    Timeout: `${f.Timeout ?? 0}s`,
    CodeKB: `${((f.CodeSize ?? 0) / 1024).toFixed(0)}`,
    State: sanitizeForOutput(f.State ?? "unknown"),
    LastModified: sanitizeForOutput(f.LastModified ?? "").slice(0, 10),
  }));

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, functions.length, shown.length, 0);

  const hints: string[] = [
    "Use tl_function_health_snapshot for deep inspection of a specific function",
    "Use tl_lambda_cold_start_diagnosis to identify cold start risks",
    "Use tl_lambda_security_posture for a security audit across all functions",
    ...(truncatedByPageCap ? [`Result truncated — ${allFunctions.length} functions processed. Pass cursor="${nextMarker}" to continue from this point.`] : []),
  ];

  const finalPagination = truncatedByPageCap ? { ...pagination, hasMore: true, nextCursor: nextMarker } : pagination;
  return { content: trimmed, hints, pagination: finalPagination };
};
