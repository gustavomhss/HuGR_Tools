// Monitors Tool — monitor_detail (FREE tier)
// Retrieves full monitor configuration via getMonitor API
// YAML output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { MonitorDetailParams } from "../manifest.js";
import { formatYAML, enforceTokenBudget, getTokenBudget, noDataError } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";
import { formatTimestamp } from "./helpers.js";

interface MonitorResponse {
  id?: number;
  name?: string;
  type?: string;
  query?: string;
  message?: string;
  tags?: string[];
  options?: Record<string, unknown>;
  overall_state?: string;
  created?: string;
  created_at?: string;
  modified?: string;
  creator?: { email?: string; name?: string };
  thresholds?: Record<string, number>;
  multi?: boolean;
}

export const monitorDetailHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as MonitorDetailParams;
  const detail = params.detail as DetailLevel;

  const raw = (await ctx.provider.getMonitor(params.monitor_id)) as MonitorResponse;

  // v1 getMonitor returns the monitor directly (not wrapped in data)
  if (!raw || !raw.id) {
    throw noDataError(`monitor #${params.monitor_id}`, "current");
  }

  // Build YAML data
  const yamlData: Record<string, unknown> = {
    name: raw.name ?? "unnamed",
    type: raw.type ?? "unknown",
    query: raw.query ?? "",
    message: raw.message ?? "",
    thresholds: raw.thresholds ?? raw.options?.thresholds ?? {},
    tags: raw.tags ?? [],
    options: raw.options ?? {},
    overall_state: raw.overall_state ?? "unknown",
    created: formatTimestamp(raw.created ?? raw.created_at ?? ""),
    modified: formatTimestamp(raw.modified ?? ""),
    creator: raw.creator?.email ?? "unknown",
  };

  const yaml = formatYAML(yamlData);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(`Monitor status: ${raw.overall_state ?? "unknown"}`);
  if (raw.modified) {
    hints.push(`Last modified: ${formatTimestamp(raw.modified)}`);
  }
  if (raw.multi) {
    hints.push("Multi-alert monitor (grouped)");
  }

  // Assemble output
  const header = `# monitor_detail response (${detail} mode)\n\n## Monitor #${params.monitor_id}\n\n`;
  const hintsSection = `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;
  const fullContent = header + yaml + hintsSection;

  // Token budget enforcement
  const budget = getTokenBudget(detail, ctx.env);
  const { content, pagination } = enforceTokenBudget(fullContent, budget, 1, 1, 0);

  return { content, hints, pagination };
};
