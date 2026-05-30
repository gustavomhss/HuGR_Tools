// Monitors Tool — slo_report (PRO tier)
// Checks SLO report generation status via getSLOReportStatus API
// YAML output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { SloReportParams } from "../manifest.js";
import { formatYAML, enforceTokenBudget, getTokenBudget, noDataError } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";
import { formatTimestamp } from "./helpers.js";

export const sloReportHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as SloReportParams;
  const detail = params.detail as DetailLevel;

  const raw = (await ctx.provider.getSLOReportStatus(params.report_id)) as {
    data?: {
      id?: string;
      type?: string;
      attributes?: {
        status?: string;
        created_at?: string;
        slo_ids?: string[];
        timeframe?: { from?: string; to?: string };
        [key: string]: unknown;
      };
    };
  };

  if (!raw.data?.id) {
    throw noDataError(`SLO report ${params.report_id}`, "current");
  }

  const attrs = raw.data.attributes ?? {};

  // Build YAML data
  const yamlData: Record<string, unknown> = {
    report_id: raw.data.id,
    status: attrs.status ?? "unknown",
    created_at: attrs.created_at ? formatTimestamp(attrs.created_at) : "",
    slo_ids: attrs.slo_ids ?? [],
    timeframe: attrs.timeframe ?? {},
  };

  const yaml = formatYAML(yamlData);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(`Report status: ${attrs.status ?? "unknown"}`);
  hints.push("Reports are created via Datadog UI or API");

  // Assemble output
  const header = `# slo_report response (${detail} mode)\n\n## SLO Report ${params.report_id}\n\n`;
  const hintsSection = `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;
  const fullContent = header + yaml + hintsSection;

  // Token budget enforcement
  const budget = getTokenBudget(detail, ctx.env);
  const { content, pagination } = enforceTokenBudget(fullContent, budget, 1, 1, 0);

  return { content, hints, pagination };
};
