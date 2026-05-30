// Logs Tool — log_pipelines (PRO tier)
// Lists configured log pipelines with order via getLogPipelineOrder + listLogPipelines
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { LogPipelinesParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";

interface LogPipelineRow {
  name: string;
  filter_query: string;
  processors_count: string;
  is_enabled: string;
  order: string;
}

export const logPipelinesHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as LogPipelinesParams;
  const detail = params.detail as DetailLevel;

  // Fetch pipeline order and pipeline list in parallel
  const [orderRaw, pipelines] = await Promise.all([
    ctx.provider.getLogPipelineOrder() as Promise<{
      pipeline_ids?: string[];
    }>,
    ctx.provider.listLogPipelines() as Promise<
      Array<{
        id?: string;
        name?: string;
        filter?: { query?: string };
        processors?: unknown[];
        is_enabled?: boolean;
        type?: string;
      }> | null
    >,
  ]);

  const pipelineIds = orderRaw.pipeline_ids ?? [];
  const safePipelines = pipelines ?? [];

  // Build order lookup (1-based position)
  const orderMap = new Map<string, number>();
  pipelineIds.forEach((id, i) => {
    orderMap.set(id, i + 1);
  });

  // Build rows
  const rows: LogPipelineRow[] = safePipelines.map((pipeline) => {
    const id = pipeline.id ?? "";
    const order = orderMap.has(id) ? String(orderMap.get(id)) : "unordered";

    return {
      name: pipeline.name ?? "unnamed",
      filter_query: pipeline.filter?.query ?? "",
      processors_count: String(pipeline.processors?.length ?? 0),
      is_enabled: pipeline.is_enabled != null ? String(pipeline.is_enabled) : "unknown",
      order,
    };
  });

  // Truncate to max results
  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  // Build CSV
  const headers: (keyof LogPipelineRow)[] = [
    "name", "filter_query", "processors_count", "is_enabled", "order",
  ];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(rows.length > shownRows.length
    ? `Showing ${shownRows.length} of ${rows.length} pipelines configured`
    : `${rows.length} pipelines configured`);

  // Count enabled vs disabled
  const enabledCount = rows.filter((r) => r.is_enabled === "true").length;
  const disabledCount = rows.filter((r) => r.is_enabled === "false").length;
  hints.push(`${enabledCount} enabled, ${disabledCount} disabled`);

  // Assemble output
  const header = `# log_pipelines response (${detail} mode)\n\n## Log Pipelines\n\n`;
  const hintsSection = `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;
  const fullContent = header + csv + hintsSection;

  // Token budget enforcement
  const budget = getTokenBudget(detail, ctx.env);
  const { content, pagination } = enforceTokenBudget(
    fullContent,
    budget,
    rows.length,
    shownRows.length,
    0,
  );

  return { content, hints, pagination };
};
