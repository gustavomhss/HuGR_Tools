// Monitors Tool — downtime_detail (PRO tier)
// Retrieves full downtime details via getDowntime API
// YAML output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { DowntimeDetailParams } from "../manifest.js";
import { formatYAML, enforceTokenBudget, getTokenBudget, noDataError } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";
import { formatTimestamp } from "./helpers.js";

interface DowntimeResponse {
  data?: {
    id?: string;
    type?: string;
    attributes?: {
      scope?: string;
      message?: string;
      schedule?: { start?: string; end?: string };
      status?: string;
      monitor_identifier?: { monitor_tags?: string[] };
      notify_end_states?: string[];
      notify_end_types?: string[];
      display_timezone?: string;
      created_at?: string;
      modified_at?: string;
      [key: string]: unknown;
    };
    relationships?: {
      created_by?: { data?: { id?: string } };
    };
  };
}

export const downtimeDetailHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as DowntimeDetailParams;
  const detail = params.detail as DetailLevel;

  const raw = (await ctx.provider.getDowntime(params.downtime_id)) as DowntimeResponse;

  if (!raw.data?.id) {
    throw noDataError(`downtime ${params.downtime_id}`, "current");
  }

  const attrs = raw.data.attributes ?? {};

  // Build YAML data
  const yamlData: Record<string, unknown> = {
    scope: attrs.scope ?? ((attrs.monitor_identifier?.monitor_tags ?? []).join("; ") || "*"),
    message: attrs.message ?? "",
    schedule: {
      start: attrs.schedule?.start ? formatTimestamp(attrs.schedule.start) : "",
      end: attrs.schedule?.end ? formatTimestamp(attrs.schedule.end) : "",
    },
    monitor_tags: attrs.monitor_identifier?.monitor_tags ?? [],
    status: attrs.status ?? "unknown",
    created_by: raw.data.relationships?.created_by?.data?.id ?? "unknown",
    created_at: attrs.created_at ? formatTimestamp(attrs.created_at) : "",
    timezone: attrs.display_timezone ?? "UTC",
  };

  const yaml = formatYAML(yamlData);

  // Compute duration for hints
  let durationHint = "";
  if (attrs.schedule?.start && attrs.schedule?.end) {
    const startMs = new Date(attrs.schedule.start).getTime();
    const endMs = new Date(attrs.schedule.end).getTime();
    if (!isNaN(startMs) && !isNaN(endMs) && endMs > startMs) {
      const durationHrs = Math.round((endMs - startMs) / (60 * 60_000) * 10) / 10;
      durationHint = `Duration: ${durationHrs}h`;
    }
  }

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(`Downtime scope: ${yamlData.scope}`);
  if (durationHint) {
    hints.push(durationHint);
  }
  hints.push(`Status: ${attrs.status ?? "unknown"}`);

  // Assemble output
  const header = `# downtime_detail response (${detail} mode)\n\n## Downtime ${params.downtime_id}\n\n`;
  const hintsSection = `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;
  const fullContent = header + yaml + hintsSection;

  // Token budget enforcement
  const budget = getTokenBudget(detail, ctx.env);
  const { content, pagination } = enforceTokenBudget(fullContent, budget, 1, 1, 0);

  return { content, hints, pagination };
};
